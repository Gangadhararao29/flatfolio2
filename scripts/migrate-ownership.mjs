/**
 * Controlled Firestore ownership migration script for Flatfolio.
 *
 * Performs a FULL read-only preflight before writing anything.
 * Never executes partial writes when any mapping fails validation.
 *
 * Usage (DRY RUN by default — makes NO writes):
 *   node scripts/migrate-ownership.mjs --map=./ownership-map.json
 *
 * Apply writes only after verifying the preflight report, backing up Firestore,
 * and passing BOTH --apply and --confirm:
 *   node scripts/migrate-ownership.mjs --map=./ownership-map.json --apply --confirm
 *
 * Emulator testing:
 *   Set FIRESTORE_EMULATOR_HOST=127.0.0.1:8080,
 *       FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099,
 *       GCLOUD_PROJECT=flatfolio2
 *
 * ownership-map.json format:
 * {
 *   "apartments": {
 *     "<apartmentId>": {
 *       "adminUid": "<verified Firebase Auth UID>",
 *       "adminEmail": "<verified email matching Auth user>",
 *       "adminName": "<display name>"
 *     }
 *   }
 * }
 *
 * Do NOT delete legacy apartmentEditorTokens or editorWriteProofs documents
 * until the new UID-based authorization system has been verified in production.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const args = process.argv.slice(2);
const mapArg = args.find((arg) => arg.startsWith('--map='));
const shouldApply = args.includes('--apply');
const hasConfirm = args.includes('--confirm');
const allowOverwriteOwner = args.includes('--allow-owner-change');
const offlineOnly = args.includes('--offline');

if (!mapArg) {
  console.error('Error: --map=<path-to-ownership-map.json> is required.');
  process.exit(1);
}

if (shouldApply && !hasConfirm) {
  console.error('Error: --apply requires explicit --confirm flag after reviewing the dry-run preflight report.');
  process.exit(1);
}

const mapPath = resolve(process.cwd(), mapArg.slice('--map='.length));
const rawText = readFileSync(mapPath, 'utf8');

// Check for duplicate keys inside the "apartments" object.
function detectDuplicateApartmentKeys(jsonText) {
  const duplicates = [];
  const aptBlockMatch = jsonText.match(/"apartments"\s*:\s*\{([\s\S]*)\}/);
  if (!aptBlockMatch) return duplicates;
  const keyRegex = /^\s*"([^"]+)"\s*:\s*\{/gm;
  const seen = new Set();
  let match;
  while ((match = keyRegex.exec(aptBlockMatch[1])) !== null) {
    const key = match[1];
    if (seen.has(key)) duplicates.push(key);
    seen.add(key);
  }
  return duplicates;
}

let raw;
try {
  raw = JSON.parse(rawText);
} catch (err) {
  console.error(`Error: failed to parse ${mapPath}: ${err.message}`);
  process.exit(1);
}

const mappings = raw?.apartments;
const errors = [];
const warnings = [];

const dupKeys = detectDuplicateApartmentKeys(rawText);
for (const key of dupKeys) {
  errors.push(`Duplicate apartment mapping key detected in JSON: "${key}".`);
}

if (!mappings || typeof mappings !== 'object' || Array.isArray(mappings) || Object.keys(mappings).length === 0) {
  errors.push('Ownership map must contain a non-empty "apartments" object.');
}

const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

if (mappings && typeof mappings === 'object') {
  for (const [apartmentId, entry] of Object.entries(mappings)) {
    if (!apartmentId.trim()) {
      errors.push('Encountered an empty apartment ID key in mapping.');
      continue;
    }
    const uid = typeof entry?.adminUid === 'string' ? entry.adminUid.trim() : '';
    const email = typeof entry?.adminEmail === 'string' ? entry.adminEmail.trim().toLowerCase() : '';

    if (!uid || uid.length > 128 || /\s/.test(uid)) {
      errors.push(`Apartment "${apartmentId}" has an invalid or empty adminUid: "${entry?.adminUid ?? ''}".`);
    }
    if (!email || !emailRegex.test(email) || email.length > 254) {
      errors.push(`Apartment "${apartmentId}" has an invalid or empty adminEmail: "${entry?.adminEmail ?? ''}".`);
    }
  }
}

console.log('=== Flatfolio Ownership Migration Preflight ===');
console.log(`Map file : ${mapPath}`);
console.log(`Mappings : ${mappings ? Object.keys(mappings).length : 0}`);
console.log(`Mode     : ${shouldApply ? 'APPLY (writes enabled)' : 'DRY RUN (no writes)'}`);
if (process.env.FIRESTORE_EMULATOR_HOST) {
  console.log(`Firestore: EMULATOR (${process.env.FIRESTORE_EMULATOR_HOST})`);
}
if (process.env.FIREBASE_AUTH_EMULATOR_HOST) {
  console.log(`Auth     : EMULATOR (${process.env.FIREBASE_AUTH_EMULATOR_HOST})`);
}

if (offlineOnly && !shouldApply) {
  if (errors.length > 0) {
    console.error('\nStatic preflight FAILED:');
    for (const err of errors) console.error(`  [ERROR] ${err}`);
    process.exit(1);
  }
  console.log('\nStatic preflight PASSED (offline mode — Firestore & Auth were not queried).');
  process.exit(0);
}

let admin;
try {
  admin = await import('firebase-admin');
} catch {
  console.error(
    '\nError: "firebase-admin" is required for live preflight and --apply mode. Install it (npm install firebase-admin) or pass --offline for static JSON validation only.',
  );
  process.exit(1);
}

if (admin.default.apps.length === 0) {
  const projectId = process.env.GCLOUD_PROJECT || process.env.FIREBASE_PROJECT_ID || 'flatfolio2';
  admin.default.initializeApp({ projectId });
}

const db = admin.default.firestore();
const auth = admin.default.auth();

// 1. Read all existing apartments in Firestore.
const allAptsSnap = await db.collection('apartments').get();
const existingApts = new Map(allAptsSnap.docs.map((d) => [d.id, d.data()]));

// 2. Ensure every existing apartment has a mapping.
for (const aptId of existingApts.keys()) {
  if (!mappings || !(aptId in mappings)) {
    errors.push(`Existing apartment "${aptId}" is missing from the ownership map.`);
  }
}

// 3. Validate every mapped apartment ID, UID, email match, and ownership conflict.
const validatedPlan = [];
for (const [apartmentId, entry] of Object.entries(mappings ?? {})) {
  const aptData = existingApts.get(apartmentId);
  if (!aptData) {
    errors.push(`Mapped apartment "${apartmentId}" does not exist in Firestore.`);
    continue;
  }

  const uid = typeof entry?.adminUid === 'string' ? entry.adminUid.trim() : '';
  const mappedEmail = typeof entry?.adminEmail === 'string' ? entry.adminEmail.trim().toLowerCase() : '';
  if (!uid || !mappedEmail) {
    continue; // Already reported above.
  }

  let userRecord;
  try {
    userRecord = await auth.getUser(uid);
  } catch {
    errors.push(`Mapped Firebase Auth UID "${uid}" for apartment "${apartmentId}" does not exist.`);
    continue;
  }

  const authEmail = (userRecord.email || '').trim().toLowerCase();
  if (!authEmail) {
    errors.push(`Firebase Auth user "${uid}" (apartment "${apartmentId}") has no email address.`);
    continue;
  }
  if (authEmail !== mappedEmail) {
    errors.push(
      `Email mismatch for apartment "${apartmentId}": map has "${mappedEmail}", Firebase Auth user "${uid}" has "${authEmail}".`,
    );
    continue;
  }

  const currentOwner = typeof aptData.adminUid === 'string' ? aptData.adminUid : '';
  if (currentOwner && currentOwner !== uid) {
    const msg = `Ownership conflict on apartment "${apartmentId}": current adminUid is "${currentOwner}", map specifies "${uid}".`;
    if (allowOverwriteOwner) {
      warnings.push(`${msg} (allowed via --allow-owner-change)`);
    } else {
      errors.push(`${msg} Pass --allow-owner-change only if this reassignment is intentional.`);
      continue;
    }
  }

  validatedPlan.push({
    apartmentId,
    uid: userRecord.uid,
    email: authEmail,
    name: (typeof entry?.adminName === 'string' && entry.adminName.trim())
      || userRecord.displayName
      || authEmail,
    status: aptData.status || 'active',
    previousOwner: currentOwner,
  });
}

console.log('\n--- Preflight Report ---');
console.log(`Existing apartments in DB : ${existingApts.size}`);
console.log(`Validated updates ready   : ${validatedPlan.length}`);
console.log(`Warnings                  : ${warnings.length}`);
console.log(`Errors                    : ${errors.length}`);

for (const w of warnings) {
  console.warn(`  [WARN]  ${w}`);
}
for (const e of errors) {
  console.error(`  [ERROR] ${e}`);
}

if (errors.length > 0) {
  console.error('\nABORTED: Preflight failed. Zero writes were performed.');
  process.exit(1);
}

for (const item of validatedPlan) {
  console.log(
    `  [OK] ${item.apartmentId}: ${item.previousOwner || '(unassigned)'} -> ${item.uid} (${item.email}, "${item.name}", status=${item.status})`,
  );
}

if (!shouldApply) {
  console.log('\nDry run preflight PASSED. No writes were performed.');
  console.log('To apply after backing up Firestore, run with: --apply --confirm');
  process.exit(0);
}

console.log('\nApplying validated ownership updates...');
let updatedCount = 0;
for (const item of validatedPlan) {
  try {
    await db.collection('apartments').doc(item.apartmentId).update({
      adminUid: item.uid,
      adminEmail: item.email,
      adminName: item.name,
      status: item.status,
      updatedAt: admin.default.firestore.FieldValue.serverTimestamp(),
    });
    updatedCount += 1;
    console.log(`  UPDATED: ${item.apartmentId} -> ${item.uid} (${item.email})`);
  } catch (err) {
    console.error(`  FAILED on ${item.apartmentId} after ${updatedCount} update(s): ${err.message}`);
    console.error('  Stop and restore from your pre-migration backup if needed.');
    process.exit(1);
  }
}

console.log(`\nMigration complete: ${updatedCount} apartment(s) updated. Legacy token collections were NOT deleted.`);

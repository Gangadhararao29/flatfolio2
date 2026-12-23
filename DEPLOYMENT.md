# Flatfolio Production Deployment & Rollback Guide

> **IMPORTANT:** Do NOT deploy or run migrations against production until all local emulator tests and manual verification scenarios pass and explicit approval is given.

## Pre-Deployment Checklist

1. **Back up production Firestore data** (export via `gcloud firestore export` or Firebase Console).
2. **Verify Super Admin UID(s)** in Firebase Console → Authentication → Users.
3. Confirm `SUPER_ADMIN_UIDS` in `src/app/app.config.constants.ts` and `isSuperAdmin()` in `firestore.rules` stay synchronized with the verified production UID(s):
   - Current configured Super Admin UID: `gHty9jDCjJW6sKJe1qz7QDalWwf1`
4. Prepare `ownership-map.json` mapping every existing apartment ID to its verified Firebase Auth UID and matching email address.
5. Run the **read-only preflight dry-run** migration script (performs zero writes):
   ```bash
   node scripts/migrate-ownership.mjs --map=./ownership-map.json
   ```
   Verify all checks pass:
   - Every existing apartment in Firestore has a mapping.
   - Every mapped apartment ID exists.
   - Every mapped Firebase Auth UID exists.
   - Every mapped email matches the actual Firebase Auth user's email.
   - No duplicate apartment mappings, invalid UIDs, invalid emails, or unexpected ownership conflicts.

## Recommended Production Deployment Order

1. **Back up** production Firestore data.
2. **Verify** existing production administrator UIDs in Firebase Authentication.
3. **Review** `firestore.rules` and `firestore.indexes.json`.
4. **Deploy security rules**:
   ```bash
   firebase deploy --only firestore:rules,firestore:indexes
   ```
5. **Run controlled ownership migration** (requires explicit `--confirm`):
   ```bash
   node scripts/migrate-ownership.mjs --map=./ownership-map.json --apply --confirm
   ```
6. **Verify** existing apartment documents have `adminUid`, `adminEmail`, `adminName`, and `status: "active"`.
7. **Build & deploy Angular app**:
   ```bash
   npm run build
   firebase deploy --only hosting
   ```
8. **Smoke-test in production**:
   - Google Authentication sign-in.
   - Public apartment link (`/:apartmentId`) read-only view.
   - Monthly bill editing and PDF export.
   - Apartment Fund (`/apartment/:apartmentId/fund`).
   - Super Admin dashboard (`/super-admin`).
   - Request Admin Access workflow (primary) and Direct Email Transfer workflow (secondary).
   - Audit history entries under `apartments/{apartmentId}/auditLogs`.

> **Do NOT delete** legacy `apartmentEditorTokens` or `editorWriteProofs` documents from production until the new UID-based authorization system has been verified end-to-end.

## Recovery & Rollback Procedure

If any preflight, migration, or production verification fails:

1. **Hosting rollback**: In Firebase Console → Hosting → Release history, roll back to the previous release.
2. **Firestore rules rollback**: Restore the previous `firestore.rules` from Git history and redeploy:
   ```bash
   firebase deploy --only firestore:rules
   ```
3. **Firestore data rollback**: Re-import from the pre-deployment backup taken in Step 1 if needed. Legacy `apartmentEditorTokens` and `editorWriteProofs` remain intact.
4. **Ownership recovery**: For an individual apartment where an admin loses access, Super Admin can either send a direct email invitation (preferred) or execute an audited Emergency Recovery transfer from `/super-admin`.

## Security & Audit Limitations

- Because Flatfolio intentionally uses no Cloud Functions or separate backend server, **client-generated audit logs** under `apartments/{apartmentId}/auditLogs` are append-only via Firestore rules (`allow update: if false;`), and deletions are permitted only when Super Admin permanently deletes the parent apartment atomically. They are **not fully tamper-proof** against a malicious authenticated admin crafting direct Firestore requests.
- Apartment `get` reads are public so direct resident links (`/:apartmentId`) keep working; anonymous `list` queries on `/apartments` are denied to prevent directory enumeration.
- `adminEmail` and `adminName` stored on the apartment document are returned on public `get` requests for that apartment link.

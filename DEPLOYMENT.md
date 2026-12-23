# Flatfolio Production Deployment & Rollback Guide

> **IMPORTANT:** Do NOT deploy or run migrations against production until all local emulator tests and manual verification scenarios pass and explicit approval is given.

## Pre-Deployment Checklist

1. **Back up production Firestore data** (export via `gcloud firestore export` or Firebase Console).
2. **Verify Super Admin UID(s)** in Firebase Console → Authentication → Users.
3. Update `SUPER_ADMIN_UIDS` in `src/app/app.config.constants.ts` and `isSuperAdmin()` in `firestore.rules` with the verified production UID(s) (replacing `'super-admin-uid-local'`).
4. Prepare `ownership-map.json` mapping every existing apartment ID to its verified Firebase Auth UID.
5. Run the dry-run migration script:
   ```bash
   node scripts/migrate-ownership.mjs --map=./ownership-map.json
   ```

## Recommended Production Deployment Order

1. **Back up** production Firestore data.
2. **Verify** existing production administrator UIDs in Firebase Authentication.
3. **Review** `firestore.rules` and `firestore.indexes.json`.
4. **Deploy security rules**:
   ```bash
   firebase deploy --only firestore:rules,firestore:indexes
   ```
5. **Run controlled ownership migration**:
   ```bash
   node scripts/migrate-ownership.mjs --map=./ownership-map.json --apply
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
   - Ownership transfer request and approval flow.
   - Audit history entries under `apartments/{apartmentId}/auditLogs`.

> **Do NOT delete** legacy `apartmentEditorTokens` or `editorWriteProofs` documents from production until the new UID-based authorization system has been verified end-to-end.

## Rollback Instructions

If any production verification fails:

1. **Hosting rollback**: In Firebase Console → Hosting → Release history, roll back to the previous release.
2. **Firestore rules rollback**: Restore the previous `firestore.rules` from Git history and redeploy:
   ```bash
   firebase deploy --only firestore:rules
   ```
3. **Firestore data rollback**: Re-import from the pre-deployment backup taken in Step 1 if needed. Legacy `apartmentEditorTokens` and `editorWriteProofs` remain intact.

## Security & Audit Limitations

- Because Flatfolio intentionally uses no Cloud Functions or separate backend server, **client-generated audit logs** under `apartments/{apartmentId}/auditLogs` are append-only via Firestore rules (`allow update, delete: if false;`), but they are **not fully tamper-proof** against a malicious authenticated admin crafting direct Firestore requests.
- Apartment documents are publicly readable per requirements; `adminEmail` and `adminName` stored on the apartment document are therefore visible to anyone with the apartment link.

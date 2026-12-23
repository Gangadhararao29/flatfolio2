export const ADMIN_EMAIL = 'gangadhararao29@gmail.com';
export const SUPPORT_EMAIL = 'gangadhararao29@gmail.com';
export const APP_VERSION = '2026.12';

/**
 * Fixed, trusted Super Admin Firebase Authentication UID allowlist.
 * Replace/add verified production UIDs before deploying to production.
 * Must stay synchronized with isSuperAdmin() in firestore.rules.
 */
export const SUPER_ADMIN_UIDS: readonly string[] = [
  'gHty9jDCjJW6sKJe1qz7QDalWwf1',
];

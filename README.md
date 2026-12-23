# Flatfolio

**A clear, modern apartment maintenance and monthly billing platform.**

Flatfolio helps apartment communities record shared expenses, divide charges across flats, track payments, and keep monthly records in one place. It is a responsive Angular 22 progressive web app backed by Firebase.

**Local test apartment:** [Open test apartment](http://localhost:4200/Kuf9ARHdAqvcQX1E4Yrw)

<div align="center">

[![Angular](https://img.shields.io/badge/Angular-22-dd0031?logo=angular&logoColor=white)](https://angular.dev/)
[![Firebase](https://img.shields.io/badge/Firebase-Firestore%20%26%20Hosting-ffca28?logo=firebase&logoColor=black)](https://firebase.google.com/)
[![Bootstrap](https://img.shields.io/badge/Bootstrap-6-7952b3?logo=bootstrap&logoColor=white)](https://getbootstrap.com/)
[![PWA](https://img.shields.io/badge/PWA-Enabled-5a0fc8)](https://web.dev/progressive-web-apps/)

</div>

## Features

- **Monthly bill management** - Browse, prepare, edit, and save apartment bills.
- **Flexible expense allocation** - Divide costs equally, by meter usage, as fixed amounts, or manually.
- **Flat-wise details** - View each flat's charges, usage, custom columns, totals, and payment status.
- **Meter readings** - Record previous and current readings and calculate usage-based allocations.
- **Custom charge categories** - Configure expense groups and categories for each apartment.
- **Apartment administration** - Create apartments, generate flat numbers, and manage apartment details.
- **Role-based ownership & access** - Google-authenticated apartment admins, ownership transfer requests/invitations, and a Super Admin dashboard.
- **PDF export** - Generate and share detailed monthly bill PDFs.
- **Apartment fund tracking** - Track yearly apartment fund contributions and charges.
- **Recent apartments** - Quickly return to apartments previously opened in the browser.
- **Installable PWA** - Use the app from supported mobile and desktop browsers.

## Tech Stack

| Area | Technology |
| --- | --- |
| Frontend | Angular 22, standalone components, Angular Router |
| UI | Bootstrap 6, Bootstrap Icons, SCSS |
| Backend | Firebase Firestore |
| Authentication | Firebase Authentication with Google sign-in |
| Hosting | Firebase Hosting |
| Offline shell | Angular Service Worker |
| Testing | Vitest, Angular unit-test builder |
| Language | TypeScript 6 |

## Application Routes

| Route | Purpose |
| --- | --- |
| `/` | Flatfolio home page |
| `/:apartmentId` | Public apartment bill view and admin bill editor |
| `/apartment/:apartmentId/fund` | Yearly Apartment Fund (also accessible at `/:apartmentId/fund`) |
| `/admin` | Google-authenticated My Apartments dashboard |
| `/admin/apartments/new` | Create a new apartment |
| `/admin/apartments/:apartmentId` | Apartment settings, billing setup, ownership requests, and audit history |
| `/super-admin` | Trusted Super Admin dashboard |

## Local Development with Firebase Emulators

Development builds (`ng serve`) automatically connect to local Firebase Emulators (`src/environments/environment.development.ts`). Production builds (`ng build`) never connect to emulators (`src/environments/environment.ts`).

| Emulator | Port |
| --- | ---: |
| Authentication | 9099 |
| Firestore | 8080 |
| Hosting | 5000 |
| Emulator UI | 4000 |

Start the emulators:

```bash
npm run emulators
```

Start with persisted local data import/export:

```bash
npm run emulators:persisted
```

Run automated Firestore Security Rules tests against the emulator:

```bash
npm run test:rules
```

For production deployment, migration, and rollback steps, see [DEPLOYMENT.md](./DEPLOYMENT.md).

## Getting Started

### Prerequisites

- Node.js 20 or newer
- npm
- A Firebase project
- Firebase CLI (`npm install -g firebase-tools`)

### 1. Clone and install

```bash
git clone <your-repository-url>
cd flatfolio2
npm install
```

### 2. Configure Firebase

Create a Firebase web app and replace the configuration in:

```text
src/app/services/firebase.ts
```

Enable the following Firebase services:

- **Firestore Database**
- **Firebase Authentication** with the Google provider
- **Firebase Hosting** if you plan to deploy the app

The Super Admin UID allowlist is configured in two places and must stay synchronized:

- `SUPER_ADMIN_UIDS` in `src/app/app.config.constants.ts`
- `isSuperAdmin()` in `firestore.rules`

Update `SUPPORT_EMAIL` in `src/app/app.config.constants.ts` to your support contact email if needed.

> [!IMPORTANT]
> Firebase web configuration values identify your project and are not service-account credentials. Keep service-account keys and private credentials out of this repository.

### 3. Configure and deploy Firestore rules

Make sure `.firebaserc` points to your Firebase project, then deploy the rules:

```bash
firebase use --add
firebase deploy --only firestore:rules
```

The rules allow public `get` reads on apartment links and monthly bills while denying anonymous `list` queries on `/apartments`, and restrict all apartment administration and bill editing to authenticated owners or Super Admins.

### 4. Start the development server

```bash
npm start
```

Open `http://localhost:4200/`. The app reloads automatically when source files change.

## Running Tests

Run the unit test suite:

```bash
npm test
```

Run a production build:

```bash
npm run build
```

Build output is written to `dist/flatfolio2/browser`.

## Deploy to Firebase Hosting

Build and deploy Firebase resources:

```bash
npm run deploy
```

Or run the steps separately:

```bash
npm run build
firebase deploy
```

The GitHub Actions workflow runs tests and a production build on pull requests and pushes to `master`. It deploys to the live Firebase Hosting channel only after a successful build on `master`. Add a repository secret named `FIREBASE_SERVICE_ACCOUNT` containing a Firebase service account JSON key with permission to deploy Hosting.

After the first successful deployment, Firebase will provide a Hosting URL such as `https://<project-id>.web.app`.

The app checks for service-worker updates while it is open and shows a reload prompt when a new version is ready. Reloading applies that version without interrupting an active session.

## Project Structure

```text
src/
  app/
    admin/              Google-authenticated apartment admin dashboard and guards
    apartment/          Public apartment bills, editor, summary, and PDF export
    apartment-admin/    Apartment setup, configuration, ownership requests, and audit history
    fund/               Yearly Apartment Fund tracking
    home/               Landing page
    models/             Shared application models
    services/           Firebase, billing, permissions, and data services
    shared/             Shared UI components (confirm dialog, site header)
    super-admin/        Trusted Super Admin dashboard
    toast/              Notification component
public/
  icons/                PWA icons
  fonts/                App fonts
tests/                  Firestore rules and Auth emulator integration tests
firebase.json           Firebase Hosting and emulator configuration
firestore.rules         Firestore read and write permissions
ngsw-config.json        Angular service worker configuration
.github/workflows/      CI and Hosting deployment
```

## Firestore Collections

| Collection | Purpose |
| --- | --- |
| `apartments` | Apartment profile, flats, groups, categories, ownership metadata, and status |
| `apartments/{id}/months` | Monthly bills and payment data |
| `apartments/{id}/fundYears` | Yearly apartment fund totals and charges |
| `apartments/{id}/ownershipRequests` | Ownership access requests |
| `apartments/{id}/ownershipInvitations` | Direct email ownership invitations |
| `apartments/{id}/auditLogs` | Append-only audit history for apartment actions |

## Contributing

1. Fork the repository.
2. Create a feature branch.
3. Make and test your changes.
4. Open a pull request.

Please keep changes focused and run `npm test` and `npm run build` before submitting.

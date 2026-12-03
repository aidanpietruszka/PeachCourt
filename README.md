# PeachCourt

PeachCourt is a pickleball and tennis court finder that shows live per-court player counts and lets players post and join pickup games, focused on Atlanta-area courts. Players can check in at a court to update the live count and match with others looking for a game.

## Platforms

**Main app** — Ionic + React 19 + Vite, served from Firebase Hosting site `peachcourt-c1b2c`. Runs in the phone browser and as an installed PWA. Live at https://peachcourt-c1b2c.web.app/.

**Operations dashboard** — React + Vite, served from Firebase Hosting site `peachcourt-dashboard` (`dashboard/`). Restricted to team accounts. Live at https://peachcourt-dashboard.web.app/.

## How the pieces fit together

- The app reads the `courts` collection to populate the map, reads `courtStatus` and `activeCheckins` for live player counts, and writes to `checkins` and `activeCheckins` when a player checks in.
- Players post and join games by writing to the `matches` collection. The `onMatchCreated`, `onMatchUpdated`, and `onMatchDeleted` Cloud Functions create and manage `alerts` and `chats` documents; the app cannot create or delete those collections directly.
- Chat messages are written by members of a game to `chats/{matchId}/messages`. The `deleteExpiredChatsCron` function (runs every 15 minutes) deletes chat documents 1 hour after the game ends.
- The `gameRemindersCron` function (runs every 15 minutes) creates reminder alerts before scheduled games; `onAlertCreated` then sends the push notification. FCM tokens are stored in `users/{uid}/fcmTokens`.
- The `onAlertCreated` function sends the push notification through FCM when an `alerts` document is created.
- The app writes analytics events to the `events` collection and client errors to `clientErrors`. Both are readable only by team members.
- The dashboard reads `events`, `clientErrors`, `systemHealth`, `systemErrors`, `users`, `courts`, and `matches` to power its pages; real in-person counts reach the dashboard as `in_person_count` events in `events`. The dashboard-only collections (`events`, `clientErrors`, `systemHealth`, `systemErrors`, `inPersonCounts`) are gated by `isTeamMember()` in the Firestore security rules.
- The `deleteAccount` callable function removes the player's data: profile, check-ins, alerts, events, error logs, chat messages and team counts.
- The `billingCutoff` function listens on the `billing-alerts` Pub/Sub topic and detaches billing when spend reaches the budget threshold. See [BILLING_CUTOFF.md](BILLING_CUTOFF.md).
- `config/flags` stores feature flags, readable by signed-in users and writable only from the Firebase console.
- `config/teamAccounts` stores the UIDs that identify team members; it gates all dashboard and admin operations.

## Repository layout

| Path | Contents |
|---|---|
| `src/pages/` | App screen components |
| `src/components/` | Shared UI components (map, match board, tabs layout, etc.) |
| `src/hooks/` | React hooks for Firestore listeners and auth state |
| `src/services/` | Firebase read/write service layer |
| `src/utils/` | Pure utility and calculation functions |
| `src/types/` | TypeScript type definitions |
| `functions/` | Cloud Functions v2 source (Node 22) |
| `dashboard/` | Operations dashboard app (React + Vite) |
| `tests/rules/` | Firestore security rules unit tests |
| `tests/e2e/` | Playwright end-to-end specs (iPhone WebKit, Android Chromium, dashboard Desktop Chrome) |
| `tests/DEVICE_CHECKLIST.md` | Manual device-audit checklist |
| `scripts/` | Seed, export, and one-time maintenance scripts |
| `firestore.rules` | Firestore security rules |
| `firestore.indexes.json` | Composite and single-field index definitions |
| `BILLING_CUTOFF.md` | How the `billingCutoff` function works and its one-time setup |

## Setup

Node 22 is required (specified in `functions/package.json`).

```sh
npm install
npm --prefix functions install
npm --prefix dashboard install
```

### Environment variables

Create a `.env.local` file in the repo root for the main app and a `.env.local` in `dashboard/` for the dashboard. Names only — never commit values.

**Main app (`src/`)**

| Name | Purpose |
|---|---|
| `VITE_FIREBASE_API_KEY` | Firebase project API key |
| `VITE_FIREBASE_AUTH_DOMAIN` | Firebase Auth domain |
| `VITE_FIREBASE_PROJECT_ID` | Firebase project ID |
| `VITE_FIREBASE_STORAGE_BUCKET` | Firebase Storage bucket |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | FCM sender ID |
| `VITE_FIREBASE_APP_ID` | Firebase app ID |
| `VITE_FIREBASE_VAPID_KEY` | FCM VAPID key for web push |
| `VITE_USE_EMULATORS` | Set to `true` to point at local emulators |
| `VITE_EMU_AUTH_PORT` | Auth emulator port (default `9099`) |
| `VITE_EMU_FIRESTORE_PORT` | Firestore emulator port (default `8080`) |
| `VITE_EMU_FUNCTIONS_PORT` | Functions emulator port (default `5001`) |
| `VITE_AUTO_NEAR_MS` | Auto check-in "near court" threshold in ms |
| `VITE_AUTO_AWAY_MS` | Auto check-in "away from court" threshold in ms |
| `VITE_AUTO_INTERVAL_MS` | Auto check-in polling interval in ms |

**Dashboard (`dashboard/src/`)**

| Name | Purpose |
|---|---|
| `VITE_FIREBASE_API_KEY` | Firebase project API key |
| `VITE_FIREBASE_AUTH_DOMAIN` | Firebase Auth domain |
| `VITE_FIREBASE_PROJECT_ID` | Firebase project ID |
| `VITE_USE_EMULATORS` | Set to `true` to point at local emulators |
| `VITE_EMU_AUTH_PORT` | Auth emulator port |
| `VITE_EMU_FIRESTORE_PORT` | Firestore emulator port |
| `VITE_EMU_FUNCTIONS_PORT` | Functions emulator port |

## Run and test

| Command | What it covers |
|---|---|
| `npm run dev` | Main app dev server with hot reload |
| `npm --prefix dashboard run dev` | Dashboard dev server on port 5185 |
| `npm run build` | TypeScript check and Vite production build of the main app |
| `npm run build.dashboard` | TypeScript check and Vite production build of the dashboard |
| `npm run build.functions` | TypeScript compile of Cloud Functions |
| `npm run lint` | ESLint across the project |
| `npm run test.unit` | Vitest unit tests for the main app (`src/**/*.test.ts`) |
| `npm run test.unit.dashboard` | Vitest unit tests for the dashboard |
| `npm run test.functions` | Vitest unit tests for Cloud Functions |
| `npm run test.rules` | Firestore security rules tests against the Firestore emulator |
| `npm run test.push` | All unit tests: app, dashboard, functions, and rules |
| `npm run test.e2e` | Playwright e2e against iPhone WebKit and Android Chromium, run in parallel with Auth, Firestore, and Functions emulators |
| `npm run test.e2e.dashboard` | Playwright e2e for the dashboard against Desktop Chrome with emulators |
| `npm run test.smoke.dashboard` | Dashboard Hosting smoke test: builds the dashboard, starts the Hosting emulator, and runs the smoke spec |
| `npm run test.mutation` | StrykerJS mutation tests for the main app and Cloud Functions |
| `npm run test.smoke` | Playwright smoke suite against the deployed production app (iPhone 14 and Pixel 7) |
| `npm run export` | Exports anonymized event data to CSV files in `exports/`; requires `scripts/serviceAccountKey.json` |
| `npm test` | Full suite: `test.push`, both e2e suites, and the dashboard Hosting smoke test |

## Deploy

```sh
# Build both apps and deploy hosting, functions, Firestore rules, and indexes in one step
npm run deploy

# Deploy only Cloud Functions (builds them first)
npm run deploy.functions
```

The `billingCutoff` function requires one-time setup before it can protect against runaway spend. See [BILLING_CUTOFF.md](BILLING_CUTOFF.md) for the Pub/Sub topic, budget alert, and IAM steps.

## Security and privacy

`scripts/serviceAccountKey.json` is required by the scripts in `scripts/` and is listed in `.gitignore`. It must never be committed to the repository.

Only UIDs listed in `config/teamAccounts` can sign in to the operations dashboard. All dashboard-only Firestore collections (`events`, `clientErrors`, `systemHealth`, `systemErrors`, `inPersonCounts`) are readable only by team members.

The app uses device location to sort courts and for automatic check-in. Only the distance from the court at check-in is stored. Location history is not stored.

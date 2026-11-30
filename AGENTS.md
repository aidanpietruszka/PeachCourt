# PeachCourt

CS 4261 team project (team SAC State: Sam, Aidan Pietruszka, Charles Tharp). Pickleball and tennis court finder and player-matching web app. Sprint 5 (Minimum Viable Prototype) is due Dec 5, 2026, 5:59am.

## Stack

- Ionic + React 19 + Vite, TypeScript, Leaflet map, Capacitor geolocation
- Firebase: Hosting (site `peachcourt-c1b2c`), Firestore (us-east1), Auth, Cloud Functions v2 (Node 22), FCM
- Tests: Vitest (unit, functions, rules), Playwright (e2e), StrykerJS (mutation, added in ticket 1)
- Dashboard (ticket 17 onward): separate web app in `dashboard/`, second Hosting site, laptop browsers

## Layout

- `src/pages`, `src/components`, `src/hooks`, `src/services`, `src/utils`, `src/types`
- `functions/` Cloud Functions
- `tests/rules` rules tests, `tests/e2e` Playwright specs, `tests/e2e/support.ts` shared helpers
- `tests/probe/` reviewer probe tests, never committed
- `scripts/` seed, export and one-time scripts, `firestore.rules`, `firestore.indexes.json`

## Commands

- `npm run lint`
- `npm run build` and `npm run build.functions`
- `npm run test.push` runs app and dashboard unit tests, Functions tests, and Firestore rules tests
- `npm test` runs the push test suites, iPhone and Android E2E, desktop dashboard E2E, and the dashboard Hosting smoke test
- `npm run test.unit`, `npm run test.functions`, `npm run test.rules`, `npm run test.e2e`
- After ticket 1: e2e runs on two Playwright projects (iPhone WebKit, Android Chromium) with the Auth, Firestore and Functions emulators; `npm run test.mutation` runs StrykerJS
- Never run `npm run deploy` or any `firebase deploy` unless Sam asks in this session

## Sources of truth

- Jira: cloudId `efabffed-b348-4031-abe6-b23f3f4ec239`, project `SAC`, epic SAC-39, Sprint 5 id 6, Done transition id `41`, issue type `Task`
- Figma: file key `spBreGfQAaPx8A8qY8YkOM`. Pages: Sprint 5 Overview, Sprint 5 Fixes, App Flows, Operations Dashboard (2nd platform), Components
- Each ticket lists its frames with node IDs. Read them with `create_session`, then `get_metadata` and `get_screenshot`. Always go by node ID, never by code alone
- Code collisions: fix codes F1–F12 (Fixes page) are not screen codes F1–F6 (App Flows, Profile & Privacy). G5 no longer exists; the dashboard is G1–G4, G6, G7, G7b
- Behind-the-scenes specs: Z6 alert defaults, Z7 chat membership, Z8 client error logging, Z9 testing setup, Z10 dashboard access and data, Z11 player-facing messages

## Ticket order (Sprint 5)

| # | Key | Code | Work |
|---|---|---|---|
| 1 | SAC-70 | T1 | Testing setup |
| 2 | SAC-71 | N1 | Client error logging |
| 3 | SAC-68 | F1 | Onboarding gate on every route |
| 4 | SAC-69 | F2 | Shared alert defaults |
| 5 | SAC-72 | F3 | Host in their game chat |
| 6 | SAC-73 | F4 | Turn on game alerts card |
| 7 | SAC-74 | F5 | Onboarding save errors |
| 8 | SAC-75 | F6 | Alert setting off stops banner and inbox |
| 9 | SAC-76 | F7 | Google redirect in Home Screen app |
| 10 | SAC-77 | F8 | Live data error states |
| 11 | SAC-78 | F9 | Chat input above keyboard |
| 12 | SAC-79 | F10 | Remove code comments |
| 13 | SAC-80 | F11 | Delete account deletes all data |
| 14 | SAC-81 | P1 | What data is stored |
| 15 | SAC-85 | F12 | Friendly failure messages |
| 16 | SAC-86 | P2 | App wording matches Figma |
| 17 | SAC-61 | G1 | Dashboard app and admin sign-in |
| 18 | SAC-62 | G2 | Live activity |
| 19 | SAC-63 | G3 | Usage and engagement |
| 20 | SAC-64 | G4 | Hypotheses Q1–Q4 |
| 21 | SAC-82 | G6 | Errors and health |
| 22 | SAC-83 | G7 | Users and team accounts |
| 23 | SAC-84 | G7b | Court details editor |

Start a ticket only after every ticket in its "Complete after" line is merged. Device-audit polish (P3+) will be added later.

## Workflow per ticket

1. Read the Jira ticket and every Figma frame it lists
2. Post a short plan: what changes, how it behaves, which tests come first. Wait for approval
3. `git checkout main && git pull`, then create branch `SAC-<number>-<short-name>`
4. Write the tests first. Bug tickets: show them failing on `main`
5. Write the code until every test passes
6. Run `/review-ticket SAC-<number>`. Fix blocking findings. At most two review rounds, then hand the rest to Sam
7. Run lint, the app, Functions and dashboard builds, and `npm run test.push`. The push gate runs them again before each ticket push
8. Commit, push and open a PR into `main` with the evidence block below
9. Sam does the real-iPhone check when the ticket requires one
10. After the merge: `git checkout main && git pull`, delete the branch locally and on the remote, `rm -f .git/objects/stale-maintenance-lock`, move the Jira ticket to Done

Codex may be credited as a co-author on commits and PRs.

## Evidence block (every PR)

- Ticket and Figma frames checked
- Tests written first: names, and the failing run on `main` (or the real-iPhone before check)
- Suite counts after: unit, functions, rules, and mutation score where used. Report any E2E runs and note that the complete E2E check is deferred to the Sprint 5 release gate
- Bug hunter and test critic: findings and how each was resolved
- Real-iPhone check: needed or not, and result once Sam has done it

## Test gate

- Before a ticket push, pass lint, the app, Functions and dashboard builds, and `npm run test.push`
- Keep E2E tests up to date on each ticket. Run the full `npm test` on `main` after the last Sprint 5 ticket is merged. All E2E suites and the Hosting smoke test must pass before release
- Keep every suite up to date with each change
- Tests cover edge cases and boundaries, not only the happy path: missing fields, existing accounts, every entry route, offline and failed saves, time boundaries, permissions, both browsers
- Test data must include profiles with missing fields; never assume every field is set
- When a test fails, find the cause. Never weaken or delete an assertion to get green
- After changing logic, confirm the tests would fail if the logic were wrong

## Code rules

- No comments in code of any kind (the no-comments hook rejects them)
- No logic or features that were not asked for
- Keep existing file structure and naming
- Players never see database or Firebase error text. Every failed action shows the Z11 message ('Couldn't <action>. Check your connection and try again.'), never fails silently, and is logged as `save_failed`

## Data facts

- Team accounts: `config/teamAccounts` field `uids`; rules helper `isTeamMember()`. Team accounts are the dashboard admins
- Feature flags (`config/flags`) are read by the app and changed only in the Firebase console, never from the dashboard
- After ticket 3, events need a `users/{uid}` doc; posting, joining and check-ins need `onboardingDone == true`
- Alert defaults: new games, game reminders and changes to my games on; chat messages off. Missing setting = default
- Deleting an account deletes all of the player's data (ticket 13)

## Decisions

- Every interval is 1 hour: game length, court report expiry, check-in length and the chat deletion delay (chats are deleted 1 hour after the game ends)
- Check-in length is fixed at 60 minutes in the UI; 30 is backend and rules capability only. No duration selector without a Figma frame
- These stay as they are: the 30-minute "Still here?" prompt, the 15-minute function schedules, the 3 and 5 minute auto check-in timers, the 30-minute analytics cutoff
- Firestore rules cannot query other documents, so the game overlap check is in the app (service guard plus UI). Accepted for the prototype
- $5 billing cutoff (`billingCutoff` function) stays

## Working with Sam

- Concise and plain. Findings as short bullets with counts; tables as real tables
- Plans in plain language first; no code until Sam approves
- Every change includes the git steps (branch, test, push, PR) and the post-merge steps

## Open items outside the tickets

- SAC-86: Sam decides whether chat-message alerts show the message text (D10 shows 'Court 2?') before its plan is approved
- Device audit by the team on real phones, then polish tickets P3+
- Notebook: bug table F1–F12, P1, P2; privacy; limitations; data model; second platform (5 dashboard pages, flags changed in the console only); tools; fix the 'filesgo' typo; 'manage users' narrowed to 'view users'
- Architecture, data model and data flow diagrams
- Recruit more testers; survey only after the app and all fixes are done
- SAC-65 is a removed placeholder; Sam may delete it
- Release gate: 48-hour team trial with 0 client errors on G6, starting by Dec 3 6am at the latest

## Known quirk

Ionic leaves `ion-router-outlet` with `aria-hidden="true"` after posting a game or after acting quickly on the check-in confirmation. It only affects screen readers and is not being fixed for the prototype. In e2e tests that need `getByRole`, reload the page or wait for the modal to close first.

## Known pitfalls

Found by the reviewer test run on SAC-54 and SAC-12.

- Missing fields: `if (!profile.someSetting)` treats a missing setting as off. Use the shared defaults (`alertTypeEnabled`), never a bare truthiness check
- Fixtures that always set every field hide missing-field bugs. Every suite needs at least one profile without the field under test
- Gates live in `ProtectedRoute`, not in the sign-in pages. Test every entry route: email sign-in, Google sign-in (new and returning), sign-up, the Welcome page, reopening the app, typing each route
- A test that only checks the URL or a toast does not prove a save. Read the document back from the emulator
- Alert text is built in three places: `functions/src/alertPush.ts` (push), `src/components/TabsLayout.tsx` (banner) and `src/pages/NotificationInboxPage.tsx` (inbox). Change and test all three together, against D3, D4 and D10
- iPhone WebKit: step 3 of onboarding in Safari (A6) has no 'Skip for now', so the shared e2e `signUp` helper must handle both A6 and A6b once the WebKit project exists
- iPhone WebKit: `Notification.requestPermission()` only works from a tap, never from a mount effect
- Fixed `waitForTimeout` sleeps exist in 5 e2e specs (notifications, authErrors, autoCheckin, prompts, abTest). Replace them with the Playwright clock or a condition wait; never add new ones
- Empty catch blocks that swallow failures (OnboardingPage steps 2 and 3) are bugs under the Z11 rule, not style
- Figma notes marked 'Sprint 5' override older ticket text. When a ticket and a frame disagree, ask Sam

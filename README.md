# Nkabom app

Angular PWA, Firebase (Hosting, Authentication and Firestore) and a Cloudflare Worker API for Nkabom, the WomensTrust alumnae community. One repo holds both. Everything runs on free plans: Firebase on Spark, and Cloudflare Workers, Workers KV and Queues on the Workers free plan, with no card on either account. Requirements and backlog are in [docs/](docs/).

## Prerequisites

- Node.js 24.x. CI uses it, and the Firebase SDK 13 packages declare Node 24.12+. Node 22.12+ also works for the app.
- Java 11+ (needed by the Firestore emulator)

## Getting started

```sh
npm install
npm start
```

`npm start` runs the Firebase Emulator Suite (Auth and Firestore), the Worker and the Angular dev server together:

| Service     | URL                   |
| ----------- | --------------------- |
| App         | http://localhost:4200 |
| Worker API  | http://127.0.0.1:8787 |
| Emulator UI | http://127.0.0.1:4000 |
| Auth        | http://127.0.0.1:9099 |
| Firestore   | http://127.0.0.1:8080 |

Local work uses the `demo-nkabom` project ID, so no Firebase login or credentials are needed. Emulator data is saved to `.emulator-data/` on exit and reloaded on the next start; delete the folder to start fresh.

## Layout

- `src/` Angular app
- `worker/` the Cloudflare Worker, the app's API, scheduled jobs and backups (TypeScript, its own `package.json`; `npm install` at the root installs it)
- `firestore.rules`, `firebase.json` Firebase config
- `scripts/` developer scripts: icon generation, the contrast check, and restoring a backup
- `docs/` requirements and backlog

## Scripts

| Command                     | What it does                                           |
| --------------------------- | ------------------------------------------------------ |
| `npm start`                 | Emulators plus dev server                              |
| `npm run serve`             | Dev server only                                        |
| `npm run emulators`         | Auth and Firestore emulators only                      |
| `npm run worker`            | Worker only, with `wrangler dev`                       |
| `npm run build:worker`      | Type-check the Worker and bundle it (dry run)          |
| `npm test`                  | App unit tests (Vitest)                                |
| `npm run test:worker`       | Worker tests (Vitest, in the Workers runtime)          |
| `npm run test:rules`        | Firestore rules and setup script tests (emulators)     |
| `npm run lint`              | ESLint (TypeScript and templates)                      |
| `npm run format`            | Format with Prettier                                   |
| `npm run format:check`      | Check formatting without writing                       |
| `npm run build`             | Production build to `dist/nkabom-app/browser`          |
| `npm run build:staging`     | Same build, with the staging Firebase config           |
| `npm run deploy:staging`    | Staging build, then deploy everything to staging       |
| `npm run deploy:production` | Production build, then deploy everything to production |
| `npm run icons`             | Regenerate the app icons from `public/icons/mark.svg`  |
| `npm run check:contrast`    | Check theme colours are readable in both modes         |

"Everything" is Hosting, Firestore rules and indexes, and the Worker.

## Continuous integration

GitHub Actions runs [.github/workflows/ci.yml](.github/workflows/ci.yml) on every pull request, every push to `main` and every release tag:

| Job      | Runs                                                                              |
| -------- | --------------------------------------------------------------------------------- |
| Frontend | `ng lint`, Prettier check, theme contrast check, app unit tests, production build |
| Worker   | Worker lint, Prettier check, type check, tests, and a dry-run build               |
| Rules    | Firestore security rules tests against the emulator                               |
| CI       | passes only if every job above passes                                             |

The deploy jobs come after **CI** and run only if it passed (see [Continuous deployment](#continuous-deployment)). The Frontend job builds with the empty web config committed in `src/environments/`, so it needs no secrets.

To stop a failing check from being merged, require the **CI** check in the branch protection (or ruleset) for `main`. It is the only check that needs listing, even when later stories add jobs.

To run the same checks locally:

```sh
npm run lint && npm run format:check && npm run check:contrast && npm test -- --watch=false && npm run build \
  && npm run test:worker && npm run build:worker \
  && npm run test:rules
```

## Continuous deployment

Once the **CI** check has passed, [.github/workflows/ci.yml](.github/workflows/ci.yml) deploys through [.github/workflows/deploy.yml](.github/workflows/deploy.yml) (FR-8.2). A failed check skips every deploy.

| When                                      | Deploys                                                                   | Where                                          |
| ----------------------------------------- | ------------------------------------------------------------------------- | ---------------------------------------------- |
| A merge (push) to `main`                  | Firestore rules and indexes, then the Worker, then Hosting                | Staging                                        |
| A tag `v*`, such as `v1.0.0`, on `main`   | The same, once you approve it                                             | Production                                     |
| A pull request from a branch of this repo | Hosting only, to a preview channel that lasts 7 days, linked in a comment | Staging, at `nkabom-staging--pr-{n}-….web.app` |

Each deploy writes the Firebase web config into the app from the environment's secret ([scripts/write-environment.mjs](scripts/write-environment.mjs)), builds, then signs in to Google with Workload Identity Federation, so no Google key is stored anywhere, and to Cloudflare with an API token kept in GitHub. Deploys to one environment run one at a time. Hand deploys (`npm run deploy:staging`) still work as before.

A preview shows the pull request's version of the app against staging's Firestore and Worker; rules and Worker changes in the pull request reach staging only when it is merged. Email and password sign-in works on a preview. Google sign-in (NKB-210) does not, since Firebase Auth accepts it only from listed domains and preview addresses change.

### Releasing to production

1. Check staging, which already runs what is on `main`.
2. Tag the commit on `main` and push the tag:

   ```sh
   git switch main && git pull
   git tag v1.0.0
   git push origin v1.0.0
   ```

   Or on GitHub: **Releases > Draft a new release**, a new tag such as `v1.0.0` on `main`, then **Publish release**.

3. CI runs on the tag, then **Deploy production** waits. In the run on the **Actions** tab, choose **Review deployments**, tick `production` and **Approve and deploy**. A tag on a commit that is not on `main` is refused.

Number releases `vMAJOR.MINOR.PATCH`: the patch for fixes, the minor for new features.

### Setting up deploys

Once, signed in as the shared project accounts:

1. **Google, for each project:** open the [Google Cloud console](https://console.cloud.google.com), choose the project, and open **Cloud Shell** (the `>_` button at the top right; it has `gcloud` and costs nothing). There, run:

   ```sh
   git clone https://github.com/JoanaMamley/nkabom-wt.git && cd nkabom-wt
   scripts/setup-github-deploy.sh nkabom-staging
   ```

   Then the same with `nkabom-prod`. [scripts/setup-github-deploy.sh](scripts/setup-github-deploy.sh) makes a `github-deployer` service account with only the roles a deploy needs (Hosting, Firestore rules and indexes, and reading the project), and a Workload Identity Federation provider that trusts GitHub's tokens only from this repository and that environment: for production, only from a `v*` tag in the `production` environment. It prints `GCP_WORKLOAD_IDENTITY_PROVIDER` and `GCP_SERVICE_ACCOUNT` for step 3.

2. **Cloudflare:** in the dashboard, **My Profile > API Tokens > Create Token**, use the **Edit Cloudflare Workers** template, and change it:
   - add **Account > Queues > Edit**, which the deploy needs for the job queues;
   - remove **Workers R2 Storage**, which is not used;
   - **Account Resources:** only the shared account; **Zone Resources:** all zones (the Worker uses no zone, so nothing is reached through it).

   Create it and copy the token: Cloudflare shows it once. The account ID is on **Workers & Pages**, on the right.

3. **GitHub,** in the repository's **Settings**:
   - **Environments > New environment** `staging`. Add the secret `FIREBASE_WEB_CONFIG`, the output of `node scripts/write-environment.mjs staging --print` run where your local `environment.staging.ts` has the real config, the variables `GCP_WORKLOAD_IDENTITY_PROVIDER` and `GCP_SERVICE_ACCOUNT` printed in step 1 for `nkabom-staging`, and the variable `PRIVACY_CONTACT`, the privacy notice's contact address. A deploy stops if `PRIVACY_CONTACT` is missing.
   - **New environment** `production`: tick **Required reviewers** and add yourself, leave **Prevent self-review** off, and under **Deployment branches and tags** choose **Selected branches and tags** and add a tag rule `v*`. Then the same secret and variables, with `production` and `nkabom-prod`.
   - **Secrets and variables > Actions:** the repository secret `CLOUDFLARE_API_TOKEN` and the repository variable `CLOUDFLARE_ACCOUNT_ID`, from step 2.

To check it: merge a pull request and watch **Deploy staging** finish on the **Actions** tab, then open the staging app. A pull request gets its preview comment once CI passes.

If a Google step fails with `PERMISSION_DENIED` for a permission the roles above do not give, add the role that has it to `ROLES` in the script, run it again, and re-run the job. If the Cloudflare step fails with an authentication error (code 10000), the token is missing a permission from step 2.

**Checked** on 31 October 2026 (NKB-121): pull request #26 got its preview comment and the preview loaded; merging it deployed staging, after which the staging API accepted the preview address and still refused other addresses; and `v1.0.0` deployed production once approved, with the app built against `nkabom-prod` and the production API accepting only the production app.

## Configuration and secrets

- `src/environments/environment.development.ts` points the app at the emulators.
- `src/environments/environment.ts` and `environment.staging.ts` hold the production and staging Firebase web config. The committed copies are empty: fill them in locally and keep them out of commits with `git update-index --skip-worktree src/environments/environment.ts src/environments/environment.staging.ts` (see [docs/handbook/account-setup.md](docs/handbook/account-setup.md)). CI builds with the empty copies; automated deploys write the real ones from GitHub secrets (see [Continuous deployment](#continuous-deployment)). Each also names its Worker as `apiUrl`, which is not secret, so the committed copies have it (the development copy points at `wrangler dev`). The same local copies also hold `privacyContact`, the email address the privacy notice gives for questions about personal data (FR-1.14). It stays out of the repo with the rest, so the shared account's address is never committed ([docs/handbook/accounts.md](docs/handbook/accounts.md)); a build without it, such as CI's, tells people to contact the executives instead.
- Server-side secrets (the Google service account key, the Gmail app password, the photo link key) never go in this repo. They are Worker secrets, set with `wrangler secret put` (see [Worker](#worker)). `.env*`, key files and service account JSON are git-ignored.
- The Worker's settings are in [worker/wrangler.jsonc](worker/wrangler.jsonc), one block per environment.

## Environments and deploys

| Alias        | Project ID       | Used for                                 |
| ------------ | ---------------- | ---------------------------------------- |
| `default`    | `demo-nkabom`    | Emulators only; there is no real project |
| `staging`    | `nkabom-staging` | Trying changes against real services     |
| `production` | `nkabom-prod`    | The live app                             |

Both real projects belong to the shared project Google account (NKB-113). They stay on the free Spark plan, which cannot be billed, so server code runs in a Cloudflare Worker on its free plan rather than in Cloud Functions: Cloud Functions, scheduled functions and Firestore exports all need the Blaze plan, which needs a card (NKB-114 to NKB-120). Because the default alias is the demo project, a bare `firebase deploy` fails instead of reaching a real project: always name one.

Deploy by hand with `npm run deploy:staging` or `npm run deploy:production`. Each builds the app with that project's config and deploys Hosting, Firestore rules and indexes, and that environment's Worker together. Sign in first with `npx firebase login` and `npx wrangler login`, using the shared project accounts. Usually you do not need to: GitHub Actions deploys staging on every merge and production on a release (see [Continuous deployment](#continuous-deployment)).

Firebase Hosting serves only HTTPS (FR-8.2): it redirects plain HTTP and sends a `Strict-Transport-Security` header itself, so `firebase.json` does not set one.

### Setting up a project

Create the shared project accounts (Google and Cloudflare) first, following [docs/handbook/account-setup.md](docs/handbook/account-setup.md), which also walks through steps 1 to 3 below in the consoles. How the accounts are protected and recovered is in [docs/handbook/accounts.md](docs/handbook/accounts.md).

Once for each of `nkabom-staging` and `nkabom-prod`, signed in as the shared project account:

1. In the [Firebase console](https://console.firebase.google.com), create the project with exactly that ID, on the Spark plan. If the ID is taken, choose another and change it in `.firebaserc` and in that environment's block of [worker/wrangler.jsonc](worker/wrangler.jsonc) (`FIREBASE_PROJECT_ID`, `ALLOWED_ORIGINS` and `APP_URL`).
2. **Firestore Database > Create database** in production mode. The location cannot be changed later; use the same one for both projects.
3. **Project settings > Your apps**: add a web app, then copy its config into `src/environments/environment.staging.ts` (staging) or `environment.ts` (production), with `privacyContact` set to the privacy notice's contact address, locally only (see [Configuration and secrets](#configuration-and-secrets)).
4. Set up the Worker for that environment: its secrets and KV namespaces ([Setting up the Worker](#setting-up-the-worker)), its email ([Setting up Gmail](#setting-up-gmail)) and its queue ([Setting up the queues](#setting-up-the-queues)).
5. Run `npm run deploy:staging` (or `deploy:production`).
6. Create the first Primary Admin ([First Primary Admin](#first-primary-admin)).

### First Primary Admin

The first Primary Admin is created once, when a project is set up (FR-1.6, NKB-207); after that, a Primary Admin creates the other admins in the app (NKB-208). [scripts/create-primary-admin.mjs](scripts/create-primary-admin.mjs) creates the Firebase Auth account with its email marked verified, writes its `users` record with the role `primaryAdmin`, their name and the Google account for the birthday calendar, and sets the role claim. Generate a service account key as for a restore ([Restoring](#restoring)), then, from the repo root:

```sh
node scripts/create-primary-admin.mjs --project nkabom-prod --key ~/Downloads/nkabom-prod-firebase-adminsdk-….json \
  --email ama@example.com --name "Ama Mensah" --calendar-email ama@gmail.com
```

`--calendar-email` can be left out when it is the login address. It asks you to type the project ID before writing anything. It stops, saying why and changing nothing, if the project already has a Primary Admin or the address already has an account. The account gets a random password that no one sees: the Primary Admin sets their own with **Forgot password?** on the login page, which also proves they own the address, then logs in. Afterwards delete the key file as after a restore.

Locally, leave out `--project` and `--key` to create one in the emulators that `npm start` runs (project `demo-nkabom`). The password reset email, link included, is then printed in the `wrangler dev` output ([Email](#email)). `tests/create-primary-admin.spec.ts` runs the script against the emulators in `npm run test:rules`.

## Logged-out access

Everything needs a login except login, sign-up, the privacy notice and the terms of service (FR-1.12, NKB-206, NKB-212), with the two steps that confirm a sign-up's email address (`/check-email`, `/verify-email`), which the emailed link may open on another device, and the two that reset a forgotten password (`/forgot-password`, `/reset-password`). Each layer denies by default:

- **Pages:** every route in [src/app/app.routes.ts](src/app/app.routes.ts) sits under one parent that runs `defaultDeny` ([src/app/core/guards.ts](src/app/core/guards.ts)). A page is for logged-in members with a verified email unless its route data opens it: `open('public')` for anyone, or `open('signedOut')` for anyone but someone already logged in, who goes to `/home`. Anyone else goes to `/login`. Add new pages inside that parent; [src/app/app.routes.spec.ts](src/app/app.routes.spec.ts) fails if a page sits outside it, and tries every page while logged out to check only the seven above open.
- **Data:** the Firestore rules open nothing to a signed-out user, and any path they do not name is closed (see [Data model](#data-model)); `tests/firestore.rules.spec.ts` tries every collection logged out.
- **Worker:** every endpoint needs a sign-in except the ones listed under [Worker](#worker).

### Members awaiting approval

A member's pages wait for an admin to approve their registration (FR-2.9, NKB-306). `Membership` ([src/app/core/membership.ts](src/app/core/membership.ts)) watches the member's own `members/{uid}` with Firestore's `onSnapshot` for the whole session: `Session` starts it when the Worker gives a member's role, and resets it at logout. Admins are not members and are not limited.

- **Approved:** every member page.
- **Pending:** Home, which is their waiting page, and the pages marked `openWhilePending` in [src/app/pages.ts](src/app/pages.ts): My profile, to put a mistake right before an admin looks, and the constitution they accepted.
- **Not registered, rejected or deactivated:** Home only, which shows the registration form or says why the site is closed.

`requireApproved` ([src/app/core/guards.ts](src/app/core/guards.ts)) runs on every member page except Home, so a page typed into the address bar sends the member to Home too; if the role or the profile cannot be had, Home says so. The sidebar lists only the pages the member may open, and everything changes the moment an admin decides: a member on a page their access no longer covers, as when they are deactivated, goes to Home. These only keep pages out of the way. The data behind them is the rules' and the Worker's to protect: the directory is readable only by members with an entry of their own, which only approval gives, and the collections still to come, such as mentorships, must check the same.

## Worker

The app's API is one Cloudflare Worker per environment, on the free plan at its `workers.dev` address, under the shared Cloudflare account's subdomain `nkabomwt-project`:

| Environment | Worker               | Address                                                 |
| ----------- | -------------------- | ------------------------------------------------------- |
| Local       | `nkabom-api`         | http://127.0.0.1:8787                                   |
| Staging     | `nkabom-api-staging` | https://nkabom-api-staging.nkabomwt-project.workers.dev |
| Production  | `nkabom-api-prod`    | https://nkabom-api-prod.nkabomwt-project.workers.dev    |

Writes with side effects (registration, profile edits, approvals, admin changes, mentorship, publishing, exports) go through it; the app reads Firestore directly. One exception: the **Admins** page lists admins through `GET /v1/admins` rather than reading `users` itself, because the rules let every admin read `users` but the page is for Primary Admins only, and the Worker adds what the page needs (which entry is the viewer, and `active` for a record with no `status`). Member-facing lists, such as the directory and the members list, read Firestore directly. The code is in [worker/src/](worker/src/).

Every endpoint except `/health`, the signed photo links, the two email verification endpoints, the two password reset endpoints and the set-password endpoint starts with `requireAccount` from [worker/src/users.ts](worker/src/users.ts), so admin routes are enforced on the server, not only hidden in the app (FR-1.11). It checks the caller's Firebase ID token (`requireUser` in [worker/src/auth.ts](worker/src/auth.ts)): the token must be signed by Google, issued for that environment's project, unexpired, and name a user, and its sign-in must not have been revoked; otherwise the answer is `401`. For that last check the Worker looks the account up in Firebase Auth on every call, as the Admin SDK does when asked to check revocation (NKB-209): the account must exist, not be disabled, and have been signed in to no earlier than its `validSince`. Firebase moves `validSince` on when the password changes, and the Worker does when it deactivates an admin, so other sign-ins end at once instead of when their ID token expires, up to an hour later. An account whose email address is not yet verified gets `403` (FR-1.2, see [Sign-up and email verification](#sign-up-and-email-verification)). It then reads the caller's `users/{uid}` record for their role, and on a new account's first call creates that record as `member` (FR-1.5), so the app calls `GET /v1/me` straight after sign-up and every sign-in. Admin endpoints then call `requireAdmin` ([worker/src/roles.ts](worker/src/roles.ts)), which answers `403` to a member. The role is also stored as a custom claim (`setRoleClaim` in [worker/src/firebase-auth.ts](worker/src/firebase-auth.ts), called when an admin is created or changed, NKB-207 to NKB-209), which the Firestore rules read to let admins read `users`, `members` and `directory`; the rules also check the account's `users` record, so a stale claim grants nothing, and a token with no claim is a member's. Nothing is writable from the app. The Worker reaches Firestore through its REST API, as the project's service account, which bypasses the Firestore rules the way the Admin SDK does.

| Endpoint                                    | Needs sign-in              | Takes                                                 | Returns                                                                                                  |
| ------------------------------------------- | -------------------------- | ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `GET /health`                               | No                         |                                                       | `{ ok: true }`                                                                                           |
| `GET /v1/me`                                | Yes                        |                                                       | `{ uid, role, session }`, creating the `users` record on a first call                                    |
| `POST /v1/registration`                     | Yes                        | Every profile detail, consent and constitution ID     | `201` `{ status: "pending" }` (see [Profiles](#profiles))                                                |
| `PATCH /v1/profile`                         | Yes                        | Any of the profile details                            | `204`                                                                                                    |
| `GET /v1/registrations`                     | Yes, admin                 |                                                       | `{ registrations }`, pending, oldest first, each with `duplicates` (see [Registrations](#registrations)) |
| `POST /v1/registrations/{uid}/approve`      | Yes, admin                 |                                                       | `{ uid, status: "active", emailed }`                                                                     |
| `POST /v1/registrations/{uid}/reject`       | Yes, admin                 | `{ reason? }`                                         | `{ uid, status: "rejected", emailed }`                                                                   |
| `POST /v1/account/deletion-request`         | Yes, member                |                                                       | `{ requestedAt }` (see [Account deletion](#account-deletion))                                            |
| `DELETE /v1/account/deletion-request`       | Yes, member                |                                                       | `204`, cancelling the request                                                                            |
| `GET /v1/deletion-requests`                 | Yes, admin                 |                                                       | `{ requests }`, oldest first                                                                             |
| `POST /v1/deletion-requests/{uid}/complete` | Yes, admin, recent sign-in |                                                       | `{ uid, deleted: true, emailed }`                                                                        |
| `POST /v1/constitution`                     | Yes, admin                 | `{ version, effectiveDate, summary, text }`           | `201` with the version's summary (see [Constitution](#constitution))                                     |
| `POST /v1/constitution/accept`              | Yes, member or admin       | `{ versionId }`, the current version                  | `{ versionId, version }` (see [Constitution](#constitution))                                             |
| `POST /v1/email/verification`               | Yes, not yet verified      |                                                       | `{ sentTo }`, after emailing a verification link                                                         |
| `POST /v1/email/verify`                     | No                         | `{ uid, expires, sig }` from the link                 | `{ verified: true }`                                                                                     |
| `POST /v1/password/reset-link`              | No                         | `{ email }`                                           | `{ requested: true }`, whether or not an email went                                                      |
| `POST /v1/password/reset`                   | No                         | `{ uid, expires, sig }` from the link, and `password` | `{ reset: true }`, or `{ email }` without a password                                                     |
| `POST /v1/password/set`                     | No                         | `{ uid, expires, sig }` from the link, and `password` | The same, for a new admin's set-password link                                                            |
| `POST /v1/admins`                           | Yes, Primary Admin         | `{ name, email, calendarEmail? }`                     | `201` `{ uid, email, name, calendarEmail }` (see [Admin accounts](#admin-accounts))                      |
| `GET /v1/admins`                            | Yes, Primary Admin         |                                                       | `{ admins }`, each `{ uid, name, email, calendarEmail, role, status, self }`                             |
| `PATCH /v1/admins/{uid}`                    | Yes, Primary Admin         | `{ role }`: `admin` or `primaryAdmin`                 | `{ uid, role }`                                                                                          |
| `POST /v1/admins/{uid}/deactivate`          | Yes, Primary Admin         |                                                       | `{ uid, status: "deactivated" }`                                                                         |
| `POST /v1/admins/{uid}/reactivate`          | Yes, Primary Admin         |                                                       | `{ uid, status: "active" }`                                                                              |
| `DELETE /v1/admins/{uid}`                   | Yes, Primary Admin         |                                                       | `{ uid, deleted: true }`                                                                                 |

The photo endpoints are listed under [Photo storage](#photo-storage), and the admin test email under [Email](#email).

Send the token as `Authorization: Bearer <ID token>`. Errors come back as `{ error }` with the status; an unexpected failure is a `500` whose details go only to the Worker's log, as `Request failed`.

**CORS:** only the origins in `ALLOWED_ORIGINS` (the app's `web.app` and `firebaseapp.com` addresses, staging's preview channels as `https://nkabom-staging--*.web.app`, and `localhost:4200` locally) get CORS headers, for `GET`, `POST`, `PUT`, `PATCH` and `DELETE` with `Authorization` and `Content-Type`. Add a custom domain there if the app later gets one.

**Adding an endpoint:** add a case to `route` in [worker/src/index.ts](worker/src/index.ts), call `requireAccount` first (and `requireAdmin` from [worker/src/roles.ts](worker/src/roles.ts) for admin endpoints), and throw `HttpError` for answers such as `400` or `403`. Firestore helpers are in [worker/src/firestore.ts](worker/src/firestore.ts): `getDocument` for a single read, and `runTransaction` for any change, which reads with `tx.getAll`, adds writes with `tx.create`, `set`, `update` and `delete` (`SERVER_TIME` as a value stores the commit time), and commits them all or none. Firestore runs the function again if the transaction clashes with another, so keep side effects such as email outside it.

### Session expiry

Sessions end after inactivity, and sooner for admins (NKB-205, FR-1.10). The limits are in [worker/src/sessions.ts](worker/src/sessions.ts):

| Role                 | Idle limit | Longest session     |
| -------------------- | ---------- | ------------------- |
| Member               | 30 days    | No limit            |
| Admin, Primary Admin | 30 minutes | 12 hours from login |

- **The Worker** knows each sign-in by its time (the ID token's `auth_time`, which stays the same as Firebase renews the token) and keeps when it last called in `sessions/{uid}`. `requireAccount` refuses an expired sign-in with `401` `{"error":"Your session has expired. Please log in again."}`, and otherwise records the activity, writing at most once a minute. A sign-in it has not seen counts as idle since it began, so an old one cannot come back as new. Entries idle for more than 30 days are removed as others are written.
- **The Firestore rules** check the same for admin reads: the sign-in must be under 12 hours old and active within the last 31 minutes (one more for the Worker's once-a-minute writes). A member's own reads are not checked there; the Worker and the app end those sessions.
- **The app** ([src/app/core/session.ts](src/app/core/session.ts)) logs out on time by itself, using the limits `GET /v1/me` returns as `session` (`idleSeconds`, and `expiresAt` for admins). Activity is a tap, key press or scroll, shared between tabs. While the app is in use it calls `GET /v1/me` every few minutes (3 for admins, 5 for members), since reading Firestore alone tells the Worker nothing. A `401` from any Worker call logs out too, and the login page then says the session has expired. The default-deny route guard starts this watching on every logged-in page, however someone arrives, such as straight after confirming their email. An admin who closes the app straight after using it may therefore be logged out up to 3 minutes early.
- Firebase renews ID tokens itself; nothing here changes that.

To change a limit, change it in `sessions.ts` and in `adminSessionActive` in [firestore.rules](firestore.rules).

### Sign-up and email verification

Email sign-up (NKB-202, FR-1.1, FR-1.2) is at `/sign-up`. The app creates the Firebase Auth account, then calls `POST /v1/email/verification`, and the Worker emails a link from the `verifyEmail` template in [worker/src/email-templates.ts](worker/src/email-templates.ts) (FR-8.5). The link goes to the app's `/verify-email` page, which passes it to `POST /v1/email/verify`; the Worker checks it and marks the address verified through Firebase Auth's REST API ([worker/src/firebase-auth.ts](worker/src/firebase-auth.ts)). Code is in [worker/src/verification.ts](worker/src/verification.ts) and [src/app/sign-up/](src/app/sign-up/).

- **The link** carries an HMAC-SHA256 signature over the user ID, the address it was sent to and its expiry, keyed by `PHOTO_LINK_KEY` like the photo links. It expires after 24 hours (`VERIFY_LINK_HOURS`), and stops working if the account's address changes. Opening it again after it worked is harmless.
- **Until the address is verified,** `requireAccount` answers `403` and the Firestore rules give the account nothing, so it cannot log in to any part of the site.
- **Resends** are limited to one a minute and 5 a day per account (`RESEND_SECONDS`, `MAX_EMAILS_PER_DAY` in [worker/src/email-limits.ts](worker/src/email-limits.ts)), recorded in `emailVerifications/{uid}`, and to 100 a day across all accounts (`MAX_EMAILS_PER_DAY_IN_ALL`, in `emailVerifications/_all`), since accounts are free to create. Each send is counted in a transaction before it goes, so requests sent at the same moment cannot get past the limits, and a send that fails is not counted. Together they keep sign-ups from using up the shared Gmail allowance.
- **Locally,** the email, link included, is written to the `wrangler dev` log (`EMAIL_PROVIDER` is `log`).
- **Passwords** must be at least 8 characters in the app. Firebase's own minimum is 6; to enforce 8 on the server too, set it under **Authentication > Settings > Password policy** in each project (free).

### Google login

Members can log in or sign up with Google (NKB-210, FR-1.1): **Continue with Google** sits under the form on `/login` and `/sign-up` ([src/app/google-sign-in/](src/app/google-sign-in/)). The first Google login creates the Firebase account; Google addresses come verified, so there is no verification email, and the app starts the session (`GET /v1/me`, which creates the `users` record as `member`) and goes to `/home`, where the registration form will be (NKB-301). On the login page, **Remember me** applies to Google too; from sign-up the sign-in is remembered.

- **Admins** log in with email and password, or with Google once it is linked to their admin account (FR-1.9, NKB-213). For a `@gmail.com` address Firebase links it on the admin's first Google login, keeping their password (checked on staging, November 2026); for other addresses the admin logs in with their password once after Google, as members do (below). Any other sign-in method is refused, by the Worker (`403`) and the rules. Because Google then guards an admin account as much as the password does:
  - **Recent sign-in for managing admins.** Adding, promoting, demoting, deactivating, reactivating and deleting admins need a sign-in from the last 15 minutes (`requireRecentSignIn` in [worker/src/roles.ts](worker/src/roles.ts)). Otherwise the Worker answers `403` with `code: "recent-sign-in-required"`, and the app's **Confirm it's you** dialog ([src/app/confirm-sign-in/](src/app/confirm-sign-in/), [src/app/core/recent-sign-in.ts](src/app/core/recent-sign-in.ts)) asks the admin to sign in again with their password or Google, then makes the change. In the app installed on an iPhone's Home Screen, where a Google pop-up cannot work, an admin with Google only is asked to log out and in again. Wrap future sensitive calls, such as exports, in `RecentSignIn.run` and add the check to their endpoints.
  - **A notice on the first Google sign-in.** The first time an admin's account is signed in to with Google, the Worker emails them (`adminGoogleSignIn` template) and the other active Primary Admins (`adminGoogleSignInAlert`), since whoever holds a `@gmail.com` account can read the admin's own email, and records `admin.googleSignIn` in the audit log, so they can raise the alarm if it was not them; `googleSignInNoticeAt` on their `users` record marks it done.
  - **2-Step Verification.** The `adminInvite` email and the notice ask admins who use Google to turn on 2-Step Verification for that Google account. Nkabom cannot check or enforce it.
  - **A way back.** If Firebase ever takes an admin's password off, **Forgot password?** sets one again: the Worker sends reset links to an admin's account even when it has no password, though not to a member's ([worker/src/password-reset.ts](worker/src/password-reset.ts)).
- **An address that already has an email and password account** (FR-1.3, NKB-213). For most addresses Firebase answers `auth/account-exists-with-different-credential`. If Google says the address is verified, the app keeps the Google sign-in in the tab's memory ([src/app/google-sign-in/pending-google-link.ts](src/app/google-sign-in/pending-google-link.ts)) and opens `/login` with the address filled in, asking for the password. Once the member logs in, the page adds Google to the account with `linkWithCredential`, so they keep one user ID and one `users` record and can use either next time. It links only an account whose verified address is the one Google gave, a member's or an admin's (NKB-213): never an unverified account or a different address, and an unverified Google address is not kept at all. If linking fails, the login still goes ahead. Firebase treats Google as the owner of `@gmail.com` addresses, so for those it signs in to the existing account itself, keeping its user ID. On staging (November 2026) a verified member's account then listed both sign-ins and both worked; if the account's own address was unverified, Firebase takes its password off. The linking for other addresses has not been tried on staging yet.
- **Pop-up or redirect:** Google opens in a pop-up, except in the app installed on an iPhone's or iPad's Home Screen, where a pop-up cannot hand the sign-in back to the app. There the page goes to Google and comes back, and the page it returns to finishes the login (`Accounts.logInWithGoogle` and `googleRedirectResult` in [src/app/core/accounts.ts](src/app/core/accounts.ts)). Safari blocks the storage the redirect needs unless the Firebase config's `authDomain` is the address the app is served from, so set it as in step 4 below.
- **Locally,** the Auth emulator shows its own page for choosing or adding a pretend Google account.
- **Facebook** login was built (NKB-211) and removed again (November 2026): Meta lets the public use an app only after business verification and its data handling questions, which was more than Nkabom needs. Members use email and password or Google.
- **Previews** cannot use Google sign-in ([Continuous deployment](#continuous-deployment)).

### Setting up Google login

Once per project, signed in as the shared account. Done on both projects (November 2026); still to check on staging, on a computer, an Android phone and an iPhone with the app installed, and on production after its next release.

1. **Turn on the provider.** [Firebase console](https://console.firebase.google.com) > the project > **Security > Authentication** (or **Build > Authentication**) **> Sign-in method > Add new provider > Google > Enable**. **Public-facing name:** `Nkabom`. **Support email:** the shared account. **Save.** Firebase creates the OAuth client it needs.
2. **Check the authorized domains:** **Authentication > Settings > Authorized domains** lists `localhost`, `<project>.firebaseapp.com` and `<project>.web.app` by default. Leave them.
3. **Publish the sign-in screen.** [Google Cloud console](https://console.cloud.google.com/auth/overview) > the project > **Google Auth Platform**. NKB-113 left it in **Testing**, where only listed test users can sign in.
   - **Branding:** **App name** `Nkabom`, **User support email** the shared account. Leave the **logo** empty: adding one makes Google review the app. **Application home page** `https://<project>.firebaseapp.com`, **Application privacy policy link** `https://<project>.firebaseapp.com/privacy` (NKB-201). These are the `firebaseapp.com` addresses, not `web.app`, because Google wants the links on a domain under **Authorized domains**, and only `<project>.firebaseapp.com` is listed there; Firebase Hosting serves the same site at both. Leave **Authorized domains** as it is. **Application terms of service link** `https://<project>.firebaseapp.com/terms` (NKB-212); it is optional, but the page exists anyway. Brand verification is only needed to show the app name and logo on Google's screen, which Nkabom does not need; without it, Google's screen names the `firebaseapp.com` address instead of "Nkabom". **Save.**
   - **Audience:** **Publishing status** must say **In production**. If it says **Testing**, click **Publish app** and confirm; if it already says **In production**, there is nothing to do. The app asks only for name, email address and photo (the basic scopes), so Google does not review it, anyone with a Google account can sign in, and the **OAuth user cap** shown there does not apply. Do not click **Verify branding**: it needs the domain verified in Search Console, and fails without it, which changes nothing else.
4. **Make the iPhone Home Screen login work.** In the project's Firebase web config, set `authDomain` to `<project>.web.app` (it starts as `<project>.firebaseapp.com`): in the GitHub environment's `FIREBASE_WEB_CONFIG` secret ([Setting up deploys](#setting-up-deploys)) and in your local `src/environments/` file. The quickest way to make the secret's value is to change your local file first, then run `node scripts/write-environment.mjs <staging|production> --print` and paste its output into the secret (GitHub **Settings > Environments >** the environment **> Environment secrets**). Then, in the Google Cloud console under **Google Auth Platform > Clients**, open **Web client (auto created by Google Service)** and add `https://<project>.web.app/__/auth/handler` to **Authorized redirect URIs**. **Save**; it can take a few minutes to apply. Firebase Hosting serves `/__/auth/handler` itself, so nothing in the repo changes.

### Password reset

"Forgot password?" on the login page (NKB-203, FR-1.4) leads to `/forgot-password`, which sends the address to `POST /v1/password/reset-link`. If a password account uses it, the Worker emails a link from the `resetPassword` template in [worker/src/email-templates.ts](worker/src/email-templates.ts). The link goes to the app's `/reset-password` page, which first checks it with `POST /v1/password/reset` (no password), so a used or expired link says so at once, then sends the new password the same way. The Worker sets it through Firebase Auth's REST API, which also ends the account's other sign-ins, and marks the address verified, since only its owner could open the link. Code is in [worker/src/password-reset.ts](worker/src/password-reset.ts) and [src/app/password-reset/](src/app/password-reset/).

- **The link** is signed like the verification link, over the user ID, the address, the time the password was last set and its expiry. Setting the password changes that time, so each link works once, and an older link stops working once a newer one is used. Nothing is stored for it. It expires after 1 hour (`RESET_LINK_HOURS`), and the new password must be at least 8 characters, checked by the Worker too.
- **The answer is the same** whether or not an account uses the address, and whether or not a limit held the email back, so the page does not reveal who has an account. Accounts without a password (such as a Google login) and disabled accounts get no email.
- **Limits** are the same as for verification emails, counted separately in `passwordResets/{uid}` and `passwordResets/_all` ([worker/src/email-limits.ts](worker/src/email-limits.ts)).

### Admin accounts

A Primary Admin manages admins on the **Admins** page (`/admins`, linked from their home page as **Manage admins**). They create one on its **Add an admin** page (`/admins/new`), which calls `POST /v1/admins` (FR-1.6, NKB-208), giving their name, login email and the Google account for the birthday calendar (`calendarEmail`, the login address if left out). The first Primary Admin comes from the setup script instead ([First Primary Admin](#first-primary-admin)). [worker/src/admins.ts](worker/src/admins.ts):

1. Refuses anyone but a Primary Admin (`403`), and an address that already has an account, such as a member's (`409`).
2. Creates the Firebase Auth account with its email marked verified and a random password no one sees, so it logs in with email and password, and with Google once linked (FR-1.9).
3. Emails a set-password link from the `adminInvite` template (FR-1.8). It opens `/set-password`, the reset page with its own wording, which calls `POST /v1/password/set`. It is signed like a reset link, so it works once, and expires after 72 hours; after that, the admin uses **Forgot password?**. A reset link never works as a set-password link, nor the other way round.
4. Writes the `users` record (role `admin`, `name`, `email`, `calendarEmail`) with an `admin.create` audit entry, then sets the role claim.

If the email cannot be sent, or the record cannot be written, the account is deleted again and the Primary Admin can simply try again. Admins sign in with email and password, or with Google once linked: the Worker answers `403` to an admin signed in any other way (the token's `firebase.sign_in_provider`), and the Firestore rules give them no admin reads (see [Google login](#google-login), NKB-213). Each change on the **Admins** page needs a sign-in from the last 15 minutes.

The **Admins** page lists every admin from `GET /v1/admins` and, for each admin but the Primary Admin viewing it, offers what FR-1.6 and FR-1.7 allow (NKB-209). Each action is recorded in the audit log:

- **Make Primary Admin** and **Make admin** (`PATCH /v1/admins/{uid}`) change the role in the `users` record, which takes effect at once, then the role claim (`admin.roleChange`, with the old and new role).
- **Deactivate** (`POST /v1/admins/{uid}/deactivate`) marks the `users` record `status: "deactivated"` and removes the admin's `sessions` record, so the Worker answers them `401` and the Firestore rules refuse their reads at once (`admin.deactivate`). It then disables their Firebase account and moves its `validSince` on, so they cannot sign in again and their sign-ins in progress are revoked. If that last step fails, the record alone keeps them out, and **Deactivate** can be pressed again.
- **Reactivate** (`POST /v1/admins/{uid}/reactivate`), offered for a deactivated admin, marks the record `active` again and re-enables the Firebase account (`admin.reactivate`). The admin keeps their user ID, password, role and audit history, and logs in again with their password; the sign-ins revoked at deactivation stay revoked. Until the account is enabled they still cannot sign in, so if that step fails they stay out, and **Reactivate** can be pressed again. A deactivated admin's role cannot be changed until they are reactivated, and one whose Firebase account a stalled deletion already removed cannot be reactivated (`409`), only deleted.
- **Delete** (`DELETE /v1/admins/{uid}`) deactivates the admin first, then deletes their Firebase account, then their `users`, `sessions`, `emailVerifications` and `passwordResets` records (`admin.delete`). If a step fails, the admin stays deactivated and **Delete** can be pressed again. Audit entries stay, with the email address the admin had.

**The last Primary Admin** can never be demoted, deactivated or deleted. FR-1.7 names demoting and deleting; deactivation is blocked too, since a deactivated last Primary Admin would leave no one able to manage admins, and the setup script will not create another while their record exists. No one can change their own account here, and each change runs in a Firestore transaction that also reads the caller's own `users` record, which must still say an active Primary Admin when the change commits. So whatever the change, the caller is left as a Primary Admin. If two Primary Admins demote each other at the same moment, Firestore makes the second transaction run again, and it then finds its caller demoted and refuses.

### Settings and secrets

| Name                          | Kind    | Value                                                                                                                                               |
| ----------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FIREBASE_PROJECT_ID`         | setting | `nkabom-staging` or `nkabom-prod`; `demo-nkabom` locally                                                                                            |
| `ALLOWED_ORIGINS`             | setting | Origins allowed by CORS, comma-separated                                                                                                            |
| `FIRESTORE_EMULATOR_HOST`     | setting | Local only: the Firestore emulator                                                                                                                  |
| `FIREBASE_AUTH_EMULATOR_HOST` | setting | Local only: the Auth emulator                                                                                                                       |
| `PHOTOS`, `BACKUPS`           | KV      | The environment's Workers KV namespaces for photos (NKB-115) and backups (NKB-119)                                                                  |
| `GOOGLE_SERVICE_ACCOUNT`      | secret  | The project's Firebase service account key, the whole JSON file                                                                                     |
| `PHOTO_LINK_KEY`              | secret  | A random key that signs photo links, email verification links and password reset links; a fixed value locally (see [Photo storage](#photo-storage)) |
| Email settings and secrets    |         | See [Email](#email)                                                                                                                                 |

Settings and KV namespace IDs are in [worker/wrangler.jsonc](worker/wrangler.jsonc). The staging and production blocks do not inherit the local ones, so the emulator settings never reach a deployed Worker, and the Worker also accepts emulator tokens only for a `demo-` project. Secrets are set per environment with `npx wrangler secret put NAME --env staging` (or `production`), run in `worker/`; each one is stored encrypted by Cloudflare and cannot be read back. Worker secrets are free.

### Local development

`npm start` (or `npm run worker` next to `npm run emulators`) runs the Worker with `wrangler dev` at http://127.0.0.1:8787, against the Auth and Firestore emulators, and with local KV kept in `worker/.wrangler/`. No Cloudflare sign-in or secrets are needed. The Auth emulator issues unsigned tokens, so locally the Worker instead checks that the token's user exists in the emulator.

To try it by hand, make a user in the Auth emulator and call the API with its token:

```sh
TOKEN=$(curl -s 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-api-key' \
  -H 'Content-Type: application/json' \
  -d '{"email":"ama@example.com","password":"secret123","returnSecureToken":true}' | jq -r .idToken)
curl -s http://127.0.0.1:8787/v1/me -H "Authorization: Bearer $TOKEN"
```

The answer is `{"uid":"…","role":"member"}`, and the first call creates the account's `users` record, which the Emulator UI then shows. Without the header the answer is `401`.

Tests run inside the Workers runtime with `@cloudflare/vitest-plugin` (`npm run test:worker`). They stand in for Google's keys, token exchange and Firestore, so they need no network or emulators. Firestore is played by [worker/src/fake-firestore.ts](worker/src/fake-firestore.ts), which answers reads, transactions and commits the way the emulator does; use `mockEmulators()` from `test-helpers.ts` in a test that signs in.

### Setting up the Worker

Once, in `worker/`, signed in as the shared project accounts (see [docs/handbook/account-setup.md](docs/handbook/account-setup.md)):

1. **Sign in to Cloudflare:** `npx wrangler login`, choose the shared Cloudflare account and click **Allow**. `npx wrangler whoami` then shows the shared account's address.
2. **Create the KV namespaces,** two per environment:

   ```sh
   npx wrangler kv namespace create nkabom-photos-staging
   npx wrangler kv namespace create nkabom-backups-staging
   npx wrangler kv namespace create nkabom-photos-prod
   npx wrangler kv namespace create nkabom-backups-prod
   ```

   If Wrangler offers to add each one to the config, say no. Put each printed `id` in place of the matching `REPLACE_WITH_…` in [worker/wrangler.jsonc](worker/wrangler.jsonc), and commit it: the IDs are not secret.

3. **Deploy staging:** from the repo root, `npm run deploy:staging`. It deploys Hosting, the Firestore rules and indexes, and `nkabom-api-staging`. At the end Wrangler prints the Worker's address, which should match the [table above](#worker). The middle part is the account's `workers.dev` subdomain, `nkabomwt-project`; if it ever changes, update the table. For production, deploy only the Worker for now, so its secrets have somewhere to go: `npm --prefix worker run deploy:production`. Nobody calls it until the app does.
4. **Set the service account key,** for each project. In the [Firebase console](https://console.firebase.google.com), open the project, then **Project settings > Service accounts > Generate new private key**. A JSON file downloads. In `worker/`:

   ```sh
   npx wrangler secret put GOOGLE_SERVICE_ACCOUNT --env staging < ~/Downloads/nkabom-staging-firebase-adminsdk-….json
   ```

   (`--env production` with the `nkabom-prod` key.) Then delete the file and empty the Bin: the secret is the only copy. If a key is lost or leaks, generate a new one, set it again, and delete the old key in the Google Cloud console under **IAM & Admin > Service accounts > firebase-adminsdk > Keys**.

5. **Set the photo-link key,** a different random value per environment, never kept anywhere else:

   ```sh
   openssl rand -base64 32 | npx wrangler secret put PHOTO_LINK_KEY --env staging
   openssl rand -base64 32 | npx wrangler secret put PHOTO_LINK_KEY --env production
   ```

   Changing it later only ends the photo, verification and password reset links already handed out.

6. **Check staging** (see below).

`npx wrangler secret list --env staging` shows which secrets are set, without their values. Logs from a deployed Worker are on its **Logs** tab in the dashboard (**Workers & Pages > nkabom-api-staging**), kept for 3 days; `npx wrangler tail --env staging` follows them live.

### Checking staging

1. In the Firebase console for `nkabom-staging`: **Authentication > Sign-in method**, turn on **Email/Password** if it is off (members use it too, FR-1.1). Then **Authentication > Users > Add user** with a test address and password, and note its **User UID**.
2. Get an ID token for it, using the `apiKey` from `src/environments/environment.staging.ts`:

   ```sh
   API=https://nkabom-api-staging.nkabomwt-project.workers.dev
   TOKEN=$(curl -s "https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=<apiKey>" \
     -H 'Content-Type: application/json' \
     -d '{"email":"<test address>","password":"<password>","returnSecureToken":true}' | jq -r .idToken)
   ```

3. `curl -s $API/v1/me` answers `401` `{"error":"Sign in required"}`.
4. Change one character in the middle of the token's signature, the part after the last `.`, and call again:

   ```sh
   SIG=${TOKEN##*.}; MID=$(( ${#SIG} / 2 ))
   C=A; [ "${SIG:$MID:1}" = A ] && C=B
   curl -s $API/v1/me -H "Authorization: Bearer ${TOKEN%.*}.${SIG:0:$MID}$C${SIG:$((MID + 1))}"
   ```

   It answers `401` `{"error":"Invalid or expired sign-in"}`. Do not change the last character instead: it holds only 2 bits of the signature, so a swap can leave the signature the same and the token valid.

5. `curl -s $API/v1/me -H "Authorization: Bearer $TOKEN"` answers `{"uid":"<User UID>","role":"member","session":{"idleSeconds":2592000,"expiresAt":null}}`.
6. In **Firestore Database**, the `users` collection now has a document with the User UID as its ID, `role` `member` and the test address, written by the Worker through the service account. Leave the user and document in place as data for the restore test (NKB-119).
7. Open the staging app at `https://nkabom-staging.web.app` and check it loads.

## Installable app (PWA)

Production builds are an installable PWA (FR-4.10): a web app manifest, icons and a service worker. Firebase Hosting serves the app over HTTPS.

- **Manifest and icons:** [public/manifest.webmanifest](public/manifest.webmanifest) and [public/icons/](public/icons/). The icons are the centre symbol of the WomensTrust Alumni Association logo on white. Every PNG and `favicon.ico` are rendered from `public/icons/mark.svg` (the symbol, orange on transparent, which browsers also use as the tab icon): replace it, then run `npm run icons` (it needs Google Chrome; set `CHROME` to its path outside macOS). The script keeps the symbol inside the central 80% circle, so the same image also works as a maskable icon. The full logo, shown beside the login and sign-up forms, is `public/images/logo.svg`. Both are vectors made from the association's logo image: the lettering is traced, and the rings and the symbol are drawn from measurements of it. The browser bar colour, indigo `#2d2151`, is also set in the manifest, `src/index.html` and `src/app/core/theme.ts`; the site colours live in `src/styles.scss` (see [Light and dark theme](#light-and-dark-theme)).
- **Service worker:** the app registers [public/sw.js](public/sw.js), which loads Angular's service worker ([ngsw-config.json](ngsw-config.json)). Push handling for NKB-509 goes in the same file. Keep the name `sw.js`: changing the registered script strands installed copies on the old worker. It is on in production builds only, so `ng serve` always shows the latest code.
- **Offline:** the service worker caches the app, so it opens without a connection. While the device is offline, an offline page covers the current page. The page underneath stays in place, so a half-filled form survives a dropped connection.
- **Updates:** after a deploy, open copies keep the version they started with, and a bar offers to reload once the new version has downloaded.
- **Caching:** `firebase.json` serves `index.html`, app routes, the service worker files and the manifest with `Cache-Control: no-cache`, so the browser always checks for a new version.

To try it locally, build and serve with the Hosting emulator, then open it in Chrome (`localhost` counts as secure, so the service worker runs):

```sh
npm run build && npx firebase emulators:start --only hosting --project demo-nkabom
```

The app is then at http://localhost:5050 (not 5000, which macOS uses for AirPlay Receiver).

Until `src/environments/environment.ts` holds the real config (see [Setting up a project](#setting-up-a-project)), a production build stops at startup with `auth/invalid-api-key`. To try it before then, temporarily use the demo values from `environment.development.ts` and do not commit them.

Installing: on Android, Chrome offers **Install app** (or **Add to Home screen**). On iPhone, Safari: **Share > Add to Home Screen**. iOS uses `apple-touch-icon.png`, not the manifest icons. Lighthouse 12 removed its PWA category, so check installability in Chrome DevTools under **Application > Manifest**, which lists any installability errors.

## Light and dark theme

Every page has a light and a dark mode (FR-8.8 to FR-8.10). On a first visit the site follows the device setting; once someone presses the toggle in the header, their choice is saved in the browser (`localStorage`, key `nkabom-theme`) and applies to every page and open tab on that device.

- **Colours** live only in [src/styles.scss](src/styles.scss), as CSS custom properties (`--color-bg`, `--color-text`, `--color-primary` and so on), with a light and a dark value each. Components use the properties, never raw colours, so new screens work in both modes.
- **Brand colours** come from the logo: indigo `#2d2151` for links, focus and the brand gradient (white text on it), and orange `#d45b26` for controls, borders and the header line (`--color-primary`). The orange is too faint for small text on white (3.94:1), so coloured words use the deeper `#b2461a` (`--color-accent`); dark mode uses lighter tints of both. Main buttons have their own gradient (`--color-button-from`, `--color-button-to`): the brand indigo in light mode, a lighter indigo in dark mode, where the brand one would vanish into the page. The logo is drawn for white, so it sits on a white disc (`--color-logo-backdrop`) in both modes.
- **Contrast:** `npm run check:contrast` checks every text colour against both backgrounds at WCAG AA (4.5:1) and borders and controls at 3:1, in both modes. CI runs it, so a colour change that makes text hard to read fails the build.
- **No flash:** a small inline script in `src/index.html` applies a saved choice before the page first paints. [src/app/core/theme.ts](src/app/core/theme.ts) takes over once the app starts, and also sets the browser bar colour.

## Photo storage

Photos live in the Worker's private `PHOTOS` Workers KV namespace, one per environment (FR-2.3, FR-8.2). Nothing else can read it: the browser asks the Worker for a short-lived signed link, then uploads or downloads through the Worker with that link. The code is in [worker/src/photos.ts](worker/src/photos.ts).

| Endpoint                       | Takes                   | Returns                                                      |
| ------------------------------ | ----------------------- | ------------------------------------------------------------ |
| `POST /v1/photos/upload-url`   | `{ contentType, size }` | `{ url, path, expiresIn }`: a 5-minute PUT link and the path |
| `POST /v1/photos/download-url` | `{ path }`              | `{ url, expiresIn }`: a 10-minute GET link                   |

Both need a sign-in, like every endpoint. The links themselves do not: they point at the Worker's own address, `/photos/{uid}/{uuid}.{ext}`, and carry an HMAC-SHA256 signature over the method, path and expiry (and, for uploads, the type and size), keyed by the `PHOTO_LINK_KEY` secret. A link that is missing, changed, expired, or used for the other method is refused with `403`.

The upload link accepts only a file of the declared type (JPG, PNG or WebP) and exact size (up to 5 MB): PUT it with that `Content-Type`, and the Worker answers `204`. Send the returned `path` as `photoPath` to `POST /v1/registration` or `PATCH /v1/profile`, which accept only a photo already uploaded to the member's own `photos/{uid}/` folder. Through `download-url` members can download only their own photo, and admins any photo. The mentor directory gets other members' photos from `POST /v1/directory/photo-urls` instead ([The mentor directory](#the-mentor-directory)).

Photos are resized in the browser before they upload (NKB-302, `src/app/core/photo-resize.ts`), so the app lets members choose photos of up to 15 MB, which the Worker never sees. They are resized to 800 pixels on the longest side, as JPEG, stepping the quality down while over 150 KB. Most come out at about 100 KB, so 1,000 members use about 100 MB of KV's free 1 GB. Each upload is one of KV's free 1,000 writes a day, a limit shared by both environments and the backups (NKB-119). KV is eventually consistent: a new photo can take up to a minute to appear outside the place it was uploaded from, so the app should show the file it just uploaded rather than download it again.

Locally, `wrangler dev` keeps photos in its local KV in `worker/.wrangler/`, and signs links with the `PHOTO_LINK_KEY` in `wrangler.jsonc`, so no secret is needed. Without `PHOTO_LINK_KEY`, both endpoints answer `503` ("Signed links are not configured").

## Email

The Worker sends every email through `sendEmail` in [worker/src/email.ts](worker/src/email.ts), using a template from [worker/src/email-templates.ts](worker/src/email-templates.ts), the one place email wording lives (FR-8.5):

```ts
await sendEmail(env, { email, name }, 'registrationApproved', { firstName, appUrl });
```

Each template gives its text once, and both the plain-text and HTML versions are built from it, with typed-in values escaped. To add an email, add a template there; TypeScript then checks every caller's data.

A failed send is logged as `Email send failed`, with the provider, template, recipient and error but not the body, since that may hold a one-time link. The error is then thrown, so the caller can retry or fall back.

| Setting              | Kind    | Value                                                                        |
| -------------------- | ------- | ---------------------------------------------------------------------------- |
| `EMAIL_PROVIDER`     | setting | `gmail` (deployed Workers), `log` (local), or `brevo`                        |
| `EMAIL_FROM_NAME`    | setting | Sender name (default `Nkabom`)                                               |
| `APP_URL`            | setting | The app's address, for links in emails                                       |
| `GMAIL_USER`         | secret  | The shared project account's Gmail address, which every email is sent from   |
| `GMAIL_APP_PASSWORD` | secret  | An app password for that account (see [Setting up Gmail](#setting-up-gmail)) |
| `EMAIL_FROM`         | setting | Brevo only: sender address, on a domain verified with Brevo                  |
| `BREVO_API_KEY`      | secret  | Brevo only                                                                   |

The settings are in [worker/wrangler.jsonc](worker/wrangler.jsonc). The Gmail address is a secret rather than a setting only to keep account details out of the repo; recipients see it as the sender.

Locally, `EMAIL_PROVIDER` is `log`, so nothing is sent: emails, links included, are printed in the `wrangler dev` output. Never use `log` in a deployed Worker.

To switch provider, change `EMAIL_PROVIDER`; to add one, add a function for it in [worker/src/email-providers.ts](worker/src/email-providers.ts) and a case in `email.ts`. Callers and templates do not change.

**Test email:** `POST /v1/email/test`, for admins only, sends the `testNotification` email to the caller's own address and answers `{ sentTo }`, or `502` if sending failed. It checks the whole set-up, and is the endpoint behind the "send a test notification" button (FR-4.14).

### Gmail

The `gmail` provider sends through Gmail's mail server, `smtp.gmail.com` on port 465 over TLS, signed in as the shared project account with an app password. No domain or email service is needed. It uses the Workers TCP sockets API ([worker/src/smtp.ts](worker/src/smtp.ts)), which allows every port but 25, and builds the message itself ([worker/src/mime.ts](worker/src/mime.ts)).

**Daily limit:** Google allows a personal Gmail account about 500 emails a day, over a rolling 24 hours ([Gmail sending limits](https://support.google.com/mail/answer/22839)), and staging and production share the account. Large sends, such as telling every member of a new constitution (FR-6.7, NKB-704), send at most `BULK_EMAILS_PER_DAY` (100) a day, so 1,000 members take 10 days, and approvals, invites and alerts keep room. Past the limit Gmail refuses with `550 5.4.5`, which shows in the `Email send failed` log, and sending resumes within a day.

### Setting up Gmail

Once per environment, signed in to the shared project Google account. Each environment gets its own app password, so one can be revoked without the other.

1. Go to [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords). It needs 2-Step Verification, which the account has (see [docs/handbook/account-setup.md](docs/handbook/account-setup.md)). Google may ask for the password again.
2. Enter a name, `Nkabom staging` (or `Nkabom production`), and click **Create**. Google shows a 16-letter password once.
3. Straight away, in `worker/`, set it and the account's address as secrets. Each command asks for the value; paste it and press Enter:

   ```sh
   npx wrangler secret put GMAIL_APP_PASSWORD --env staging
   npx wrangler secret put GMAIL_USER --env staging
   ```

   Then close the Google page. The secret is the only copy; Google never shows the password again.

4. Deploy the Worker (`npm --prefix worker run deploy:staging`), and check it with the test email: in Firestore, give a test user the `admin` role in `users/{uid}`, then call `POST /v1/email/test` with that user's ID token, as in [Checking staging](#checking-staging). The email arrives from the shared account's address.

**Spam folder:** Gmail signs every message, so SPF, DKIM and DMARC all pass (checked on staging with **Show original**). Even so, a new account that has sent little has no reputation yet, and its early emails can land in spam. It improves as the account sends steady, small amounts that people open and do not mark as spam. To help, the registration-approved email asks each member to add the sender to their contacts, since Gmail rarely sends mail from a contact to spam; test inboxes should mark it **Not spam**. Sending from the project's own domain would fix it, but needs a paid domain.

**Changing the account's password cancels every app password,** and email stops with `535` (`Username and Password not accepted`) in the `Email send failed` log. After a password change, make a new app password for each environment as above and set `GMAIL_APP_PASSWORD` again; no deploy is needed. Delete old app passwords from the same page.

### Brevo

An alternative only: Brevo needs a sending domain the project does not have. Its free plan sends up to 300 emails a day. To use it:

1. Create a Brevo account with the shared project Google account, add the sending domain under **Settings > Senders, domains, IPs > Domains**, and add the DNS records Brevo shows.
2. Under **Settings > Security > Authorized IPs**, turn IP blocking off: the Worker sends from changing addresses.
3. Per environment, under **SMTP & API > API keys**, create a key named after it, and set it with `npx wrangler secret put BREVO_API_KEY --env staging` (or `production`).
4. In `wrangler.jsonc`, set `EMAIL_PROVIDER` to `brevo` and `EMAIL_FROM` to an address on the domain, then deploy.

## Scheduled jobs

Reminders, clean-ups, calendar sync and backups run as tasks in the Worker ([worker/src/jobs.ts](worker/src/jobs.ts)). Each environment has two Cron Triggers, set in [worker/wrangler.jsonc](worker/wrangler.jsonc), within the free plan's 5 per account:

| Schedule   | Cron          | Runs                                | For                                                                                                                        |
| ---------- | ------------- | ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `daily`    | `0 2 * * *`   | 02:00 UTC, which is also Ghana time | Once-a-day work: [backups](#backups), constitution notices, [the directory index](#the-mentor-directory), NKB-512, NKB-707 |
| `frequent` | `*/5 * * * *` | Every 5 minutes                     | Checks that cannot wait a day (none yet)                                                                                   |

Each trigger puts one message per task on the environment's `JOBS` queue (`nkabom-jobs-staging`, `nkabom-jobs-prod`), and the queue runs each task in an invocation of its own. That way each task gets the free plan's own limits (10 ms of CPU, 50 subrequests), and one failing task never stops the others.

To add a task, write it as a `Task` and add it to its schedule in `SCHEDULES`:

```ts
export const sendReminders: Task = {
  name: 'sendReminders',
  async run(env) {
    // ...
  },
};

export const SCHEDULES = {
  daily: { cron: '0 2 * * *', tasks: [sendReminders] },
  // ...
};
```

Every task:

- **Is retried when it fails.** A task that throws is tried again after 1, 2 and then 4 minutes: 4 attempts in all (`MAX_ATTEMPTS`). A retry repeats the whole task, so write tasks to skip work that is already done, for example by recording what was sent.
- **Logs each attempt** to the Worker's logs, with the schedule, task, time the trigger fired, attempt and duration: `Scheduled task finished`, or `Scheduled task failed` with the error, the stack and `willRetry`. Each trigger also logs `Scheduled tasks queued`. Find them on the Worker's **Logs** tab (**Workers & Pages > nkabom-api-staging**), kept for 3 days, or follow them with `npx wrangler tail --env staging`.
- **Keeps its last status in Firestore**, since the logs last only 3 days: `jobStatus/{schedule}-{task}`, such as `jobStatus/daily-backupFirestore`, with `status` (`succeeded`, `retrying` or `failed`), the attempt, the error, `lastSucceededAt` and `consecutiveFailures`. Only the Worker can read or write it; look at it in the Firebase console.
- **Emails the Primary Admins when every attempt fails,** once until the task succeeds again, so a task failing every 5 minutes sends one email, not hundreds. Until a Primary Admin exists (NKB-207), the email goes to the shared project account (`GMAIL_USER`).

Large jobs, such as emailing every member of a new constitution in batches (NKB-704) or a calendar re-sync (NKB-507), should queue their own messages on `JOBS` rather than do everything in one task: add a message type to `JobMessage` and handle it in `runJobMessages`.

**Limits:** the free plan gives the account 10,000 queue operations a day, shared by both environments, and each task run uses about 3. A daily task costs almost nothing; a task on the 5-minute schedule costs about 860 a day in each environment. Messages are kept for 24 hours.

### Running jobs locally

`npm start` runs the Worker with `wrangler dev --test-scheduled`, and `wrangler dev` runs the queue locally too. Cron Triggers do not fire on their own locally. Fire one by calling its cron:

```sh
curl 'http://127.0.0.1:8787/__scheduled?cron=0+2+*+*+*'    # daily
curl 'http://127.0.0.1:8787/__scheduled?cron=*/5+*+*+*+*'  # every 5 minutes
```

The daily trigger runs the [backup](#backups) and the [constitution notices](#constitution), which do nothing until a version is published: the Worker's terminal shows `Scheduled tasks queued`, a `Scheduled task continues` for each page, then `Firestore backup finished` and `Scheduled task finished`, and the Emulator UI shows `jobStatus/daily-backupFirestore`. The 5-minute trigger has no tasks yet, so it does nothing. Locally, emails such as the failure alert are logged, not sent.

Tests drive the triggers and the queue directly, with a test task that can be made to fail, as in [worker/src/jobs.spec.ts](worker/src/jobs.spec.ts).

### Setting up the queues

Once, in `worker/`, signed in to the shared Cloudflare account:

```sh
npx wrangler queues create nkabom-jobs-staging
npx wrangler queues create nkabom-jobs-prod
```

Then deploy each Worker as usual. The deploy adds the two Cron Triggers and connects the Worker to its queue; **Workers & Pages > nkabom-api-staging > Settings > Trigger events** lists them.

### Checked on staging

Both triggers, the retries and the alert were checked on staging with a temporary sample task (NKB-118): the 5-minute trigger ran on 23 October 2026, a forced failure was tried 4 times over about 7 minutes, sent one alert email to the shared account and no more while it kept failing, and recovered on the next deploy; the daily trigger ran at 02:00 UTC on 31 October 2026.

## Costs

The app costs nothing to run: Firebase is on the free Spark plan and Cloudflare on the Workers free plan, and neither account has a card, so neither can charge. Past a free limit, the service stops rather than bills: Firestore refuses reads or writes until its daily quota resets at midnight Pacific time, and the Worker, KV and Queues refuse requests until midnight UTC.

The limits that matter, each month's check, and what to do when one is reached are in the handbook: [docs/handbook/costs.md](docs/handbook/costs.md).

## Backups

`backupFirestore` in [worker/src/backups.ts](worker/src/backups.ts) backs up every Firestore collection each day at 02:00 UTC (FR-8.6), as a task in the [daily schedule](#scheduled-jobs), to the environment's private `BACKUPS` Workers KV namespace. It reads each collection 100 documents at a time, one page per queued step, so every invocation stays within the free plan's limits, and a failed page is retried on its own. Collections added later are backed up without a change.

| KV key                                   | Holds                                                   | Kept     |
| ---------------------------------------- | ------------------------------------------------------- | -------- |
| `firestore/{backup ID}/{collection}/{n}` | A page of up to 100 documents, as JSON                  | 30 days  |
| `firestore/{backup ID}/manifest`         | Written last: when it finished and how many documents   | 30 days  |
| `auditLog/{backup ID}/{n}`               | Audit log entries added since the previous backup       | For good |
| `firestore/latest`                       | The last finished backup, and how far the audit log got | For good |

The backup ID is the time the trigger fired, such as `2026-10-24T02:00:00Z`. A backup without a manifest did not finish. Documents are stored exactly as Firestore's REST API gives them, with their types, so a restore writes back the same values, timestamps to the microsecond included.

The audit log only grows, so each backup holds just its new entries, and those are never deleted: a restore loads every increment up to the backup it restores. Everything else is backed up whole each day and kept 30 days.

**Limits:** each page is one of KV's free 1,000 writes a day, shared with photo uploads and both environments; 1,000 members make about 35 pages a day per environment. Pages are a few hundred KB, far under KV's 25 MB for one value, and 30 days of backups for 1,000 members use roughly 100 MB of KV's free 1 GB.

Backups hold Firestore only. Photos are in Workers KV and Auth accounts in Firebase Auth, neither of which this covers.

### Restoring

[scripts/restore-backup.mjs](scripts/restore-backup.mjs) reads a backup through Wrangler, signed in to the shared Cloudflare account, writes every document to the target, then reads each one back and checks it matches the backup. Run it from the repo root.

1. **Check the backup in the emulator first.** Start it (`npm run emulators`, or `npx firebase emulators:start --only firestore`), then:

   ```sh
   node scripts/restore-backup.mjs --from staging          # or --from production
   ```

   It takes the latest backup, or the one named with `--backup 2026-10-24T02:00:00Z`; `npx wrangler kv key list --binding BACKUPS --env staging --remote --prefix firestore/` in `worker/` lists them. It restores into the emulator project `demo-restore`, which it empties first, so local data stays as it is and the check also finds documents that should not be there. It ends with `Check passed`, and the documents are in the Emulator UI under that project.

2. **Then, if needed, restore into the project.** This writes every document in the backup over the document with the same path. It does not delete documents created since the backup. Generate a service account key (**Project settings > Service accounts > Generate new private key**), then:

   ```sh
   node scripts/restore-backup.mjs --from production --to nkabom-prod --key ~/Downloads/nkabom-prod-firebase-adminsdk-….json
   ```

   It asks you to type the project ID before writing anything. Then delete `directoryIndex/all` in the Firebase console: the restored copy lacks members listed since the backup, whose `directory` entries the restore leaves in place, and the next daily run rebuilds it from the directory ([The mentor directory](#the-mentor-directory)). Until then the Mentors page is empty. Afterwards delete the key file and empty the Bin, and delete the key in the Google Cloud console under **IAM & Admin > Service accounts > firebase-adminsdk > Keys**.

Locally, `--from local` reads `wrangler dev`'s KV (add `--persist-to` if it was started with one), to try a restore without touching Cloudflare: fire the daily trigger as in [Running jobs locally](#running-jobs-locally), then restore.

### Restore tests

Test a restore from staging into the emulator once a year and after any change to the backup set-up, then add a row here.

| Date | From | Backup | Result |
| ---- | ---- | ------ | ------ |

## Data model

Types and collection names live in [worker/src/model.ts](worker/src/model.ts). Only the Worker writes these collections; [firestore.rules](firestore.rules) lets the app read what each person may see and denies every write from the app.

| Collection                  | Document ID | Holds                                                                                                                                                       | Written by                                                                     |
| --------------------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `users/{uid}`               | Auth UID    | Role: `member`, `admin` or `primaryAdmin`; an admin's name, calendar email, `status` (`active` or `deactivated`) and the constitution version they accepted | The Worker, on the account's first call, and as admins are created and managed |
| `members/{uid}`             | Auth UID    | Profile, and status: `pending`, `active`, `rejected` or `deactivated`                                                                                       | The Worker: registration, profile edits and status changes                     |
| `directory/{uid}`           | Auth UID    | Limited profile of an active member: name, photo, course or occupation, graduation year                                                                     | The Worker, in the same transaction as each `members` change                   |
| `directoryIndex/all`        | `all`       | Every `directory` entry, keyed by user ID, and `_builtAt` ([The mentor directory](#the-mentor-directory))                                                   | The Worker, with each `directory` change                                       |
| `mentorships/{id}`          | Auto ID     | A member's request to another to be their mentor: mentee, mentor, message, status ([Mentorship requests](#mentorship-requests))                             | The Worker, when a member sends a request                                      |
| `sessions/{uid}`            | Auth UID    | When each of the account's sign-ins last called the Worker ([Session expiry](#session-expiry))                                                              | The Worker, on each call, at most once a minute                                |
| `auditLog/{id}`             | Auto ID     | Admin actions: actor, action, target, time                                                                                                                  | The Worker, with the action it records; never edited or deleted                |
| `constitutionVersions/{id}` | Auto ID     | One published version of the constitution: number, effective date, summary, text                                                                            | The Worker, once, when an admin publishes it; never edited or deleted          |
| `constitution/current`      | `current`   | The current version and every version newest first, without their text                                                                                      | The Worker, in the same transaction as each new version                        |

Using the user ID as the document ID means a user can have only one profile (FR-2.6). Anything the rules do not open is denied (FR-1.12). The rules tests in `tests/` start each case from an empty emulator database.

### Profiles

Members register and edit their details only through the Worker ([worker/src/members.ts](worker/src/members.ts)), which checks every field (FR-2.2), so the checks cannot be skipped by writing to Firestore directly:

- **`POST /v1/registration`** takes `firstNames`, `surname`, `dateOfBirth` (`YYYY-MM-DD`), `stage` (`student` or `graduate`), `courseOrOccupation`, `graduationYear` and `photoPath`, all required, with `privacyConsent: true` (FR-2.7) and `constitutionVersionId`, the ID of the constitution version the member read and accepted (FR-6.8, NKB-303). It creates `members/{uid}` as `pending` with server times for `createdAt` and `updatedAt`, recording `privacyConsentAt` and the accepted `constitutionVersionId`, `constitutionVersion` and `constitutionAcceptedAt`. It answers `400` without either tick, and `409` if the member has already registered, if no constitution has been published yet, or if `constitutionVersionId` is not the current version, with `code: "constitution-changed"`, on which the form shows the new version to accept.
- **`PATCH /v1/profile`** takes any of the same fields and changes only those, setting `updatedAt` (FR-2.4, FR-2.5). An empty body `{}` changes nothing but `updatedAt`, as when a member saves the form without changing anything. Pending and active members can edit; a rejected or deactivated member gets `403`, and a caller with no profile `404`. Once a registration or an edit that sends a `photoPath` is saved, the Worker deletes every other photo in the member's folder (`deleteOtherPhotos` in `photos.ts`, NKB-304): the one replaced, and any uploaded while choosing but never saved. Members edit on the **My profile** page (`/profile`).

Both refuse any other field, such as `status` or `createdAt`, with `400`. Text is trimmed and must be 1 to 100 characters; the date of birth must be a real date in the past, from 1900; the graduation year a whole number from 1990 to the current year + 8; and the photo one uploaded to the member's own folder. A refused request answers `400` with an `error` saying what to fix.

### Full records and the directory

A member's full record, with date of birth and status, stays in `members/{uid}`, which only that member and admins can read (NKB-204). Other members see only `directory/{uid}`, which holds the FR-5.2 fields and nothing else (FR-3.1).

`syncDirectory` in [worker/src/directory.ts](worker/src/directory.ts) runs in the same transaction as every change to a profile, so the two are saved together or not at all. It lists a member once their status is `active`, copies changes to the listed fields, and removes the entry when the member is no longer active or the profile is deleted. Only active members can read the directory, so pending members see nothing (FR-2.9).

Code that changes a profile, such as approval (NKB-307) or deactivation, reads it with `readMember` and writes with `changeProfile` from `members.ts`, which updates the directory too:

```ts
await runTransaction(env, async (tx) => {
  const { profile, listed } = await readMember(tx, uid);
  changeProfile(tx, uid, profile!, listed, { status: 'active' });
  recordAudit(tx, admin, 'registration.approve', { type: 'member', id: uid });
});
```

To show another field to members, add it to `DIRECTORY_FIELDS` in `model.ts` and check FR-5.2 and the privacy notice first. Date of birth and contact details must never be added.

### The mentor directory

The **Mentors** page (`/mentors`, `MentorsPage` in [src/app/mentors/](src/app/mentors/)) lists every approved member's name, photo, course or occupation and graduation year, in name order, 24 to a page (FR-5.1 to FR-5.3, NKB-601). Members search by name, filter by any part of the course or occupation, and filter by graduation year. Approved members and admins can open it; pending members are sent to Home, and the rules refuse them the data too.

Reading every `directory/{uid}` would cost 1,000 of the free plan's 50,000 daily reads per visit at 1,000 members. So `syncDirectory` also keeps a copy of every entry in one document, `directoryIndex/all`, keyed by user ID, and the page reads only that: one read, about 150 KB at 1,000 members, well under Firestore's 1 MiB a document. The tighter limit is Firestore's 40,000 index entries per document. Each member's entry takes about 12 (the map and its five fields, each indexed both ways), so the document holds about 3,300 members. Past that, writes to it fail, and the directory needs splitting across several documents. It sets or removes the member's one field (`WriteBatch.setFields` in [worker/src/firestore.ts](worker/src/firestore.ts)), so the transaction never reads the index, and two members' changes never clash. Deleting an account removes its field too (`eraseAccount`). The app keeps the directory for 5 minutes (`Directory` in [src/app/core/directory.ts](src/app/core/directory.ts)) and does the searching and paging itself.

The daily task `buildDirectoryIndex` builds the index from the whole directory if it has never been built: on the first deploy, or after `directoryIndex/all` is deleted to have it built again. Building it sets `_builtAt`. On later days the task reads only that field. Building reads the directory and writes the index in one transaction, so a member changed at the same moment is not lost. It takes about 5 ms of CPU for 1,000 members, within the free plan's 10 ms.

Photos come from `POST /v1/directory/photo-urls` with `{ uids }`, up to 50 at once. It returns `{ urls, expiresIn }`, with 10-minute links keyed by user ID, only for members still in the directory. Only callers with a directory entry of their own, or admins, may call it; anyone else gets `403`. It costs one read per member asked for, plus one for the caller. The page asks once for the members it shows.

### Mentorship requests

An approved member asks another to be their mentor from that member's card on the **Mentors** page, with a message of up to 500 characters (FR-5.4, NKB-602). The developer decided a request only asks to be the mentor's mentee, with no topic. A mentee has one mentor, while a mentor may have many mentees.

`POST /v1/mentorships` with `{ mentorUid, message }` ([worker/src/mentorships.ts](worker/src/mentorships.ts)) creates `mentorships/{id}` as `pending`, with `menteeUid`, `mentorUid`, the trimmed message and `requestedAt`, and answers `201` with `{ id, status }`. Both members must have a directory entry, so only approved members can ask or be asked (`403` for the caller, `404` for the mentor). In the same transaction it queries the caller's own requests and the mentor's, and refuses with `409` when:

- the caller already has a mentor (an `accepted` request);
- the caller already has `MAX_PENDING_REQUESTS` (1) waiting (FR-5.10);
- the caller has already asked this member, or this member has asked the caller or is the caller's mentee;
- this member declined the caller less than `RESEND_AFTER_DECLINE_DAYS` (30) days ago (FR-5.10), with `code: "declined-recently"` and the date from which they may ask again.

Firestore transactions are serializable, so two requests sent at once cannot both get past the limits. The two limits are constants in [worker/src/model.ts](worker/src/model.ts), with copies in [src/app/core/mentorships.ts](src/app/core/mentorships.ts) so the page can say in advance what the Worker would refuse. The rules let only the mentee and the mentor read a request, and a list must filter on `menteeUid` or `mentorUid` being the caller. Deleting an account deletes the requests it sent and received (`eraseAccount`). Cancelling and ending come with NKB-605, and notifying the mentor with NKB-608.

The mentor answers on **My mentorships** (`/mentorships`, `MentorshipsPage` in [src/app/mentorships/](src/app/mentorships/)), which lists the requests waiting for the member's answer, their mentees, and the requests they sent with each one's status and the mentor's note (FR-5.5, NKB-603). Names and photos come from the directory. `POST /v1/mentorships/{id}/accept` or `/decline` with `{ note? }` (`respondToMentorship`) takes an optional note of up to `MAX_RESPONSE_NOTE` (500) characters, which the mentee reads. Only the request's mentor, with a directory entry, may answer: anyone else gets `404`, as if the request did not exist. It answers only while the request is `pending`, so the status cannot change twice: after that it refuses with `409` and `code: "already-answered"`. Accepting also needs the mentee still in the directory and without a mentor, checked in the same transaction. The answer sets `status`, `respondedAt`, `acceptedAt` or `declinedAt` (which starts the 30 days before the mentee may ask that mentor again) and `responseNote` when there is one. The page reads the member's requests as mentee and as mentor (`Mentorships.mine` and `Mentorships.received`), and reads them again if the Worker says one was already answered, as from another tab. Contact details come with NKB-604, and notifying the mentee of the answer with NKB-608.

### Registrations

Admins review pending registrations on the **Registrations** page (`/admin/registrations`) through [worker/src/registrations.ts](worker/src/registrations.ts) (FR-2.6, FR-2.9, NKB-305, NKB-307). `GET /v1/registrations` lists every `pending` member, oldest first, with their account's email. Each entry's `duplicates` lists the other profiles, of any status, with the same date of birth and the same name, ignoring case, accents and extra spaces (`duplicatesAmong`). The emails come from one batch read and the possible duplicates from one `IN` query per 30 birth dates (`findDocumentsIn` in `firestore.ts`), so even a long list stays well within the Worker's limit of 50 outgoing requests per request on the free plan. They are looked up on each request rather than stored, so they stay right after either profile is edited. A duplicate is only a warning: the page asks the admin to confirm it is a different person, and the Worker approves it like any other. Members are never told of a duplicate, as it would reveal another person's date of birth.

`POST /v1/registrations/{uid}/approve` and `.../reject` (with an optional `reason` of up to 500 characters) refuse anything but a `pending` registration with `409`, so when two admins decide at once the first decision stands. In one transaction each sets the status (`active` with `approvedAt`, or `rejected` with `rejectedAt`), updates the directory, which lists an approved member at once, and adds a `registration.approve` or `registration.reject` audit entry naming the member by user ID only, with any reason; never their name, so deleting their account (NKB-309) leaves no personal data in the log. After the commit the member is emailed (`registrationApproved` or `registrationRejected`, with the reason); `emailed: false` in the answer means the email failed, and the page tells the admin to let the member know another way. A member waiting on the home page sees the decision without reloading: while their registration is pending, the page watches their own `members/{uid}` with Firestore's `onSnapshot`, which the rules allow as they allow reading it.

### Account deletion

Members ask for their account and data to be deleted (FR-2.8, NKB-309) on **My profile**, or on Home if that is their only page (not registered, rejected or deactivated). `POST /v1/account/deletion-request` records `deletionRequests/{uid}` with the time and the account's email; asking again changes nothing, `DELETE` cancels, and admin accounts are refused, as a Primary Admin deletes those (FR-1.6). Admins carry requests out on **Deletion requests** (`/admin/deletion-requests`) within 30 days, as the privacy notice promises; the page shows the date to delete each by.

`POST /v1/deletion-requests/{uid}/complete` needs a recent sign-in, as it cannot be undone, and refuses an account with no request. `eraseAccount` in [worker/src/account-deletion.ts](worker/src/account-deletion.ts) deletes the Firebase login first, so the account cannot sign in and write again meanwhile, then every document in `ACCOUNT_COLLECTIONS` (`users`, `members`, `directory`, `sessions`, `emailVerifications`, `passwordResets`, `deletionRequests`) with a `member.delete` audit entry naming only the admin and the account's user ID, then the photos. A failure part way can be retried, as deleting what is gone succeeds. The member is then emailed (`accountDeleted`) at the address kept with the request. Add any new per-account collection to `ACCOUNT_COLLECTIONS`, so deletion removes it too; the birthday event (NKB-502) is still to add. Backups keep a deleted account for up to 30 days, until they expire (NKB-119). The development accounts page (NKB-214) deletes through `eraseAccount` too.

### Constitution

Admins publish the constitution through `POST /v1/constitution` ([worker/src/constitution.ts](worker/src/constitution.ts), FR-6.4 to FR-6.6, NKB-702) with a `version` (1 to 40 characters, unique ignoring case), an `effectiveDate` (`YYYY-MM-DD`), a `summary` of changes (up to 1,000 characters) and the `text` (up to 300,000 characters, well under Firestore's 1 MiB document limit). The text marks each article with a line starting `# ` and each section with `## `, and needs at least one article. The new version becomes the current one at once, whatever its effective date, which is recorded and shown. One transaction creates `constitutionVersions/{id}`, rewrites `constitution/current` and adds a `constitution.publish` audit entry. There is no endpoint to change or delete a version, and the rules deny every client write, so earlier versions stay as published.

Every logged-in account can read both collections, including a member still registering, who must read the constitution to accept it. The app reads `constitution/current` for the current version and the archive list, and a version's document only when its text is needed. The constitution page (`/constitution`, NKB-701) shows the current version with a table of contents, a search and a "Download PDF" button that opens the browser's print dialog, where every phone and computer can save it as a PDF; the print styles in `src/styles.scss` leave out everything but the text. Admins publish and read earlier versions at `/admin/constitution`.

**Accepting each new version** (FR-6.9 to FR-6.11, NKB-703). Members accept the current version when they register; after each new one, every pending or approved member and every admin must accept it before using anything else. The developer decided admins are held to it too. `ConstitutionGate` ([src/app/core/constitution-gate.ts](src/app/core/constitution-gate.ts)) compares the version the account accepted with the current one when the session starts on the device: a member's comes with the profile `Membership` watches, an admin's from their own `users/{uid}`, as admins have no profile. Until they match, `requireApproved` and `requireRole` send every page but Home to Home, the sidebar and footer list Home only, and Home shows the new version, its summary of changes and the accept button (`ConstitutionAcceptance`), with Log out and, for a member, Delete my account. `POST /v1/constitution/accept` records the acceptance where the registration one is: on `members/{uid}`, without changing its last-updated time, or on `users/{uid}` for an admin. It refuses a version that is no longer current with the code `constitution-changed`, and the app then shows the newer one. A rejected or deactivated member, who sees Home only anyway, is not asked, and the Worker refuses them. Publishing a version records it as accepted by the admin who published it. Like the waiting page, this keeps the pages out of the way; the rules and the Worker still decide what data an account gets.

The Members page shows the version each member accepted, marked **To accept** for a pending or approved member who has not accepted the current one, with a filter for who has and who has not (FR-6.10); exports include the version, and the audit entry the filter.

**Telling the members** (FR-6.7, NKB-704). `notifyConstitution` in [worker/src/constitution-notices.ts](worker/src/constitution-notices.ts) emails every approved member who has not accepted the current version, once per version, with its summary of changes and a link to log in, never the text. Publishing queues it at once, and it is also a task in the [daily schedule](#scheduled-jobs), which carries on until everyone has been told. It sends 10 emails per queued step and at most `BULK_EMAILS_PER_DAY` (100) a day, counted in `bulkEmails/daily`, so 1,000 members take 10 days. Each member emailed gets `constitutionNotifiedVersionId` on `members/{uid}`, so no one is emailed twice, and once no one is left, `constitutionNotices/{versionId}` is written and the daily task stops reading the members. A step that can send to no one, as when Gmail is down, is retried; members missed otherwise are tried again the next day. A newer version published meanwhile ends the older one's run. Pending members are not emailed, as FR-6.7 and the backlog speak of active members; they see the new version when they next open the app. Push, and the members' own notification settings (FR-4.18), come with the notification service (NKB-509 to NKB-511), which this should then send through.

### Audit log

To record an admin action, call `recordAudit` from [worker/src/audit.ts](worker/src/audit.ts) in the transaction that makes the change, as above, so the action is never saved without its entry. It takes the admin's account from `requireAccount` and copies their name and email into the entry. For an action that changes nothing else, such as an export, use a transaction of its own:

```ts
await runTransaction(env, async (tx) => recordAudit(tx, admin, 'members.export', null));
```

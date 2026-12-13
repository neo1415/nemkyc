# Running NEM Forms against the Firebase Local Emulator Suite

Everything here runs locally with FAKE data and a `demo-` project id. Firebase never accepts a
`demo-*` project in the cloud, so nothing can reach the live project, even by mistake. No real
`.env.local` or `apps/backend/.env` is needed, and none should be created for this.

Ports: Auth 9099, Firestore 8080, Storage 9199 (emulator defaults), backend 3002, Vite 5173.
Port 4173 is often taken by another preview; it is not used here.

## 0. One-time setup (outside the repo)

```bash
SCRATCH=/tmp/nem-emu            # any directory OUTSIDE the repo
mkdir -p $SCRATCH/emu && cd $SCRATCH/emu
npm init -y >/dev/null && npm install firebase-tools@13   # needs Java 11+ for Firestore
# Use the repo's real rules (symlinks keep them in sync):
ln -sf /home/user/nemkyc/firestore.rules firestore.rules
ln -sf /home/user/nemkyc/storage.rules storage.rules
ln -sf /home/user/nemkyc/firestore.indexes.json firestore.indexes.json
cat > firebase.json <<'EOF'
{
  "firestore": { "rules": "firestore.rules", "indexes": "firestore.indexes.json" },
  "storage": { "rules": "storage.rules" },
  "emulators": {
    "hub": { "host": "127.0.0.1" }, "logging": { "host": "127.0.0.1" },
    "auth": { "host": "127.0.0.1", "port": 9099 },
    "firestore": { "host": "127.0.0.1", "port": 8080 },
    "storage": { "host": "127.0.0.1", "port": 9199 },
    "ui": { "enabled": false }, "singleProjectMode": true
  }
}
EOF
# Fake backend env (throwaway RSA key, random CSRF/encryption keys, mail disabled):
bash /home/user/nemkyc/redesign/tools/make-emulator-env.sh $SCRATCH/backend-env
```

(The repo's own `firebase.json` uses non-default ports 8000/8002/8005; the separate config above
keeps the defaults the frontend switch expects. Absolute paths in `firebase.json` are resolved
relative to the config directory by firebase-tools, hence the symlinks.)

## 1. Start the emulators (terminal 1)

```bash
cd $SCRATCH/emu && npx firebase emulators:start --project demo-nemforms --only auth,firestore,storage
```

Data is in memory: restarting the emulators wipes it, so re-run the seed (step 3).

## 2. Start the backend (terminal 2)

```bash
cd /home/user/nemkyc
node --env-file=$SCRATCH/backend-env/backend.env apps/backend/server.js
```

`node --env-file` is used instead of `npm run dev:backend` because `scripts/startBackend.cjs`
insists on `apps/backend/.env`. The env file sets `FIRESTORE_EMULATOR_HOST`,
`FIREBASE_AUTH_EMULATOR_HOST` and `FIREBASE_STORAGE_EMULATOR_HOST`, so firebase-admin talks only to
the emulators (it verifies emulator ID tokens without Google certs). Mail cannot be sent:
`EMAIL_HOST=127.0.0.1:1`, `EMAIL_SUPPRESS_PATTERN=@` drops every recipient, and
`EMAIL_ALLOWLIST` names one non-existent address. `MOCK_IDENTITY_PROVIDERS=true` and
`VERIFICATION_MODE=mock` keep NIN/CAC lookups local. Expect one harmless startup line:
"Failed to assign super admin: There is no user record..." (the startup hook looks up
`SUPER_ADMIN_EMAIL`, which is deliberately not a real account).

## 3. Seed fake data (backend must be running)

```bash
cd /home/user/nemkyc
FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 \
FIREBASE_STORAGE_EMULATOR_HOST=127.0.0.1:9199 GCLOUD_PROJECT=demo-nemforms \
BACKEND_URL=http://localhost:3002 node redesign/tools/seed-emulator.cjs
```

The script refuses to run without the emulator hosts and a `demo-*` project id. It wipes the
emulators, then creates:

| Data | Where |
| --- | --- |
| 8 sign-in users + 8 extra table-only users | Auth emulator, `userroles`, `users` |
| ~150 submissions across all 35 collections in `src/config/submissionCatalog.ts`, fields generated from `src/config/formMappings.ts`, dates over the last 6 months, mixed statuses; claims walked through the real `claimLifecycle.applyTransition` (registered, docs requested, assessed, offer issued/queried, closed, declined) | `motor-claims`, `Individual-kyc-form`, ... |
| A placeholder "FAKE TEST DOCUMENT" PDF for every file field | Storage emulator `test-documents/...` |
| 4 identity lists (2 broker, 1 admin, 1 compliance) created through `POST /api/identity/lists`, entries then set to verified / link_sent / failed / pending | `identity-lists`, `identity-entries`, `identity-logs` |
| 3 remediation batches (completed, in progress, pending) through `POST /api/remediation/batches`, records spread over every status | `remediation-batches`, `remediation-records`, `remediation-audit-logs` |
| 90 events | `eventLogs` |
| 260 NIN/CAC verification calls | `api-usage`, `api-usage-logs`, `verification-audit-logs`, `budget-config` |

All names end in "(TEST)", emails are `@example.com`, NINs are `00000000001`, `00000000002`...,
RC numbers `RC0000001`..., phones `+234 800 000 xxxx`. Ids the capture needs are written to
`redesign/tools/.seed-output.json` (fake data only; safe to delete).

Sign-in users (password, emulator only: `Emulator-Only-Pass-1!`, override with `SEED_PASSWORD`):

| Key | Email | Role |
| --- | --- | --- |
| customer | adaeze.okafor@example.com | default (owns submissions) |
| customer-empty | new.customer@example.com | default (no submissions) |
| broker | tunde.bakare.broker@example.com | broker |
| claims | ngozi.adeyemi.claims@example.com | claims (all claim types) |
| claims-motor | emeka.nwosu.motor@example.com | claims (motor only) |
| compliance | fatima.bello.compliance@example.com | compliance |
| admin | ifeoma.chukwu.admin@example.com | admin |
| super-admin | olumide.adeleke.super@example.com | super admin |

## 4. Start the frontend (terminal 3)

```bash
cd /home/user/nemkyc
VITE_USE_FIREBASE_EMULATORS=true \
VITE_FIREBASE_API_KEY=fake-api-key VITE_FIREBASE_AUTH_DOMAIN=demo-nemforms.firebaseapp.com \
VITE_FIREBASE_PROJECT_ID=demo-nemforms VITE_FIREBASE_STORAGE_BUCKET=demo-nemforms.appspot.com \
VITE_FIREBASE_MESSAGING_SENDER_ID=0 VITE_FIREBASE_APP_ID=1:0:web:demo \
VITE_API_BASE_URL=http://localhost:3002 VITE_NODE_ENV=development VITE_VERIFICATION_MODE=mock \
npx vite --configLoader runner --port 5173 --strictPort
```

`VITE_USE_FIREBASE_EMULATORS=true` makes `src/firebase/config.ts` call `connectAuthEmulator`,
`connectFirestoreEmulator` and `connectStorageEmulator` (host from
`VITE_FIREBASE_EMULATOR_HOST`, default `127.0.0.1`). Without it the app behaves exactly as before.
To run a second emulator copy on other ports, also set `VITE_AUTH_EMULATOR_PORT`,
`VITE_FIRESTORE_EMULATOR_PORT` and `VITE_STORAGE_EMULATOR_PORT`.
Open http://localhost:5173/signin and sign in as any user above.

## 5. Capture screenshots

```bash
cd /home/user/nemkyc
# Signed in, every role, every route in auth-routes.txt + detail pages, desktop and mobile:
node redesign/tools/capture-auth.mjs --concurrency 3
# Only some roles / routes (merges into the existing log):
node redesign/tools/capture-auth.mjs --roles super-admin,claims --only '^/admin/(users|analytics)'
# Signed-out re-capture of selected public routes (incl. valid /verify/<token>) into screens/public:
node redesign/tools/capture-auth.mjs --public
```

If `require('playwright')` fails, run with `NODE_PATH=$(npm root -g)`.
Output: `redesign/screens/auth/<role>/<route-slug>--desktop.png|--mobile.png`, extra states as
`--desktop--<state>.png` (move-claim dialog, create-user dialog, upload dialog, new-batch dialog,
event detail, analytics filtered to Datapro, empty search result), and
`redesign/screens/auth/_capture-log.json` (final URL, load time, still-loading flag, blank-page
flag, console errors and failed backend/emulator requests per page).

## Safety checklist

- Never create `apps/backend/.env` or `.env.local` for this; the fake env lives outside the repo.
  (Both are gitignored anyway: `.env`, `.env.*`.)
- Project id is `demo-nemforms`; the seed refuses anything else.
- Every person, NIN, phone, company and document is fake and marked "(TEST)".

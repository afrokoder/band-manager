# AGM Band Manager — Setup

## Existing installation

Keep your existing checkout, `.env`, and audio assets under `public/loops`.
Do not recreate Firebase or Cloudflare resources. This source archive does not
contain credentials, installed dependencies or loop audio files.

Use Node 22 and install dependencies:

```bash
npm ci
npm run dev
```

Open http://localhost:5173. Use your existing Firebase users and data.

## Configure a new checkout

Copy `.env.example` to `.env` and fill in the web app configuration from
Firebase Project settings, plus the public Web Push certificate (VAPID key).
For AGM, use project `band-manager-agm-dde8a`. Enable the existing Email/Password
and Google sign-in providers and configure Firestore. Keep credentials outside
source control; do not overwrite the current project's values.

Deploy the repository's existing security rules, not permissive starter rules.
See [NOTIFICATIONS.md](NOTIFICATIONS.md) and
[notification-worker/README.md](notification-worker/README.md) for push setup.

## Git LFS and loops

Install Git LFS, then run the following in your Git checkout:

```bash
git lfs install
git lfs pull
```

The loop manifest stays in `public/loops/manifest.json`. Preserve your audio
files when copying the source from an archive. Git LFS tracks MP3, WAV and
M4A files in that folder; commit the manifest and .gitattributes with changes
to loops.

## Deploy the existing free notification setup

```bash
cd notification-worker
npx --yes wrangler@4 deploy
cd ..
npm run build
firebase deploy --only hosting --project band-manager-agm-dde8a
```

The Worker uses the preconfigured D1 database and existing
`FIREBASE_SERVICE_ACCOUNT` secret. Do not recreate the database, reset its
cursors, or deploy the Firebase Functions alternative on the Spark plan.
An existing D1 database may contain an unused legacy rate-limit table; no
database migration or deletion is needed for this cleanup.

When applying this archive over an existing checkout, remove the old
`tests/` folder and `src/utils/seedData.js` manually; copying files alone does
not remove obsolete files. The obsolete VITE_AGM_PUSH_WORKER_URL environment
variable can be left in place or removed; it is no longer read by the app.

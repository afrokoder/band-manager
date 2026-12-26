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
Use a separate development project for local work. Production is `band-manager-agm`.
Enable the existing Email/Password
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

## Deploy to production (authorized administrator only)

Use the `dev@amazinggracemn.org` Firebase account and the `band-manager-agm` project.
Configure the production web app and VAPID key in the production build environment.
Follow [notification-worker/README.md](notification-worker/README.md) to configure the production Worker and its own D1 database and secret; the checked-in configuration is a template, not a deployed Worker.
Review and merge Firestore rules with existing production protections before deploying.
Do not deploy Cloud Functions or Storage, and do not use an unscoped `firebase deploy`.

```bash
npx -y firebase-tools@latest login
npm run build
npx -y firebase-tools@latest deploy --only hosting,firestore:rules --project band-manager-agm
```

Do not recreate the production D1 database on updates, reset its cursors, or run
both notification senders at once. Do not use development credentials or database IDs for production.
An existing D1 database may contain an unused legacy rate-limit table; no
database migration or deletion is needed for this cleanup.

When applying this archive over an existing checkout, remove the old
`tests/` folder and `src/utils/seedData.js` manually; copying files alone does
not remove obsolete files. The obsolete VITE_AGM_PUSH_WORKER_URL environment
variable can be left in place or removed; it is no longer read by the app.

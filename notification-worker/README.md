# AGM free notification worker — deployment

This is the alternative to Firebase Cloud Functions. Firebase remains on Spark;
the app keeps its existing Auth, Firestore, FCM project and users. Cloudflare
Workers Free hosts the REST sender, Cron Trigger (every two minutes), and D1
delivery queue. No paid Cloudflare plan is required. Free quotas can stop
processing; they are not a guarantee of unlimited or zero-cost operation on a
paid account. Leave both providers on their free plans.

## 1. Create the least-privilege Google service account

In Google Cloud console, select **band-manager-agm-dde8a**. Under IAM & Admin >
Service Accounts, create a dedicated account named agm-push-worker. Grant only:
- Cloud Datastore Viewer (roles/datastore.viewer): reads Firestore documents.
- Firebase Cloud Messaging API Admin (roles/firebasecloudmessaging.admin):
  sends FCM messages.

These built-in roles allow project-wide read access to Firestore and sending
FCM, so treat this credential as sensitive. Do not use Owner, Editor or the
default broad Firebase Admin SDK credential if avoidable. The Worker code
only reads the schedule, messages, setlists, users and their push registrations.
Enable the Firebase Cloud Messaging API (HTTP v1) if not already enabled.
In Service Accounts > this account > Keys, create a JSON key and save it
privately outside the repository, e.g. ~/Downloads/agm-push-key.json. If your
organization prohibits key creation, ask its administrator for an approved
alternative. Never paste the key into chat, Git, or any VITE_ variable.

## 2. Create the free Cloudflare worker resources

For an existing AGM deployment, skip resource creation. The following commands
are only for a new installation. Create/sign in to https://dash.cloudflare.com/
and stay on Workers Free. From the project root:
```bash
nvm use 22
cd notification-worker
npx --yes wrangler@4 login
npx --yes wrangler@4 d1 create agm-push-state
```
The supplied wrangler.toml is already configured for the existing AGM database
and Firebase project. Do not create another database if one already exists.
For a new installation, use the new database ID and apply the migration. For
the existing installation, the original migration is already applied; do not
reset the database or its delivery cursors. The legacy rate-limit table, if
present, is unused and can remain in place. Then deploy:
```bash
npx --yes wrangler@4 d1 migrations apply agm-push-state --remote
npx --yes wrangler@4 deploy
npx --yes wrangler@4 secret put FIREBASE_SERVICE_ACCOUNT < ~/Downloads/agm-push-key.json
```
The worker URL from wrangler deploy looks like
https://agm-notification-worker.YOUR-SUBDOMAIN.workers.dev.
The /health endpoint indicates the HTTP worker is responding, not that Google
credentials, database bindings or push delivery are working. Use Cloudflare
Workers > Logs/Invocations or `npx --yes wrangler@4 tail` to inspect errors.
The first cron invocation initializes the cursors without sending old events.
Wait for that run before creating new events.

## 3. Deploy the frontend

Keep the existing Firebase web configuration and VAPID key in the root .env.
The scheduled worker does not need a public URL configured in the frontend.
For the already deployed worker, its service account secret remains in Cloudflare.

```bash
cd ..
npm run build
firebase deploy --only firestore:rules,hosting --project band-manager-agm-dde8a
```

Do not deploy Functions on Spark or run both automatic senders simultaneously.
The worker polls Firestore directly. No browser calls to the sender are needed.

## 4. Verify delivery

Open the installed mobile app and enable notifications from the bell. When
registered, eligible updates are delivered through FCM. Check delivery with
new team messages, service assignments or published setlists, and allow time
for the scheduled worker to process them. Wednesday–Friday reminders are
scheduled at/after 10 AM America/Chicago for the weekend. If delivery fails,
inspect Cloudflare Worker logs and the device's notification settings.

## Delivery behavior and limits

Polling is not instant event triggers. Normal latency is about 2 minutes plus
queue time and platform scheduling; larger queues can need multiple cycles.
No historical messages are sent when cursors initialize. The worker samples
current Firestore documents; rapid multiple updates can coalesce, and hard
deletions before polling are not observed. A canceled rehearsal is picked up
via updatedAt. RSVP edits alone do not generate schedule-update pushes.
Work older than 24 hours expires; transient failures retry up to five times.
A deterministic job key suppresses duplicate queue insertion; a process
crash after FCM acceptance but before status update can cause a retry, and
browser notification tags reduce visible duplicate alerts. Deleted/missing,
mismatched or unregistered device tokens are skipped; this read-only Google
service account does not remove Firestore records. New registrations should
replace invalid tokens. The sender never modifies the team's Firebase data.

Each two-minute scan performs seven Firestore timestamp queries (about 5,040
minimum document reads/day when empty). Actual usage also depends on events,
roster size and registration count. The Worker limits 12 rows per stream per
run, 10 queued deliveries per run, 250 member profiles and 500 token docs.
Above those bounds the roster fails visibly rather than silently missing
members. Monitor Firestore Usage, Worker invocation CPU/subrequests, D1 and
FCM logs. The Cloudflare free Worker CPU limit is strict; heavily loaded
runs may fail and need smaller batches or a different backend. Free plans
can throttle or stop workloads once their quotas are reached. Do not enable paid plans solely for this sender.

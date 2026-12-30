# ClinicOS

Multi-tenant practice management for small clinics, dentists and specialists.
Stage 1: core architecture, sign-in and roles, patient records, live queue and calendar, billing, public booking, owner analytics.
Stage 2: clinic registration, staff invitations and administration, services and clinic settings.
Stage 3: audit log, two-factor sign-in, screen lock, encryption at rest, backups.
Stage 4: email, with confirmations, reminders, invitations and password resets.
Stage 5: printable prescriptions and receipts, inventory, WhatsApp and SMS reminders, clinic branding.
Stage 6: moving appointments, time off.
Stage 7: ready for Pakistan, with rupees and +92 as defaults.
Stage 8: guided set-up, subscription plans, CSV export, Docker deployment.

## Run it

Needs Node.js 20 or later.

```bash
npm install
npm start
```

Open http://localhost:3000. Each start applies pending migrations, seeds the demo clinic if needed, and checks database integrity before listening. On a later day the demo clinic gets a fresh schedule.

| Demo account | Role | Password |
|---|---|---|
| owner@demo.clinic | Owner | demo1234 |
| raza@demo.clinic | Doctor, general practice | demo1234 |
| malik@demo.clinic | Doctor, dentistry | demo1234 |
| reception@demo.clinic | Reception | demo1234 |

The patient booking page is at `/book/gulberg-family`. Press `?` in the app for keyboard shortcuts.

`npm test` runs the API suite on in-memory SQLite databases. With `TEST_DATABASE_URL` set to a PostgreSQL server where it may create databases, the same suite runs there, plus the tests for several servers sharing one database. `npm run db:reset` deletes the development database. Settings are listed in `.env.example`.

**To put it on a server of your own, follow [DEPLOY.md](DEPLOY.md).**

## Public demo

`api/index.js` and `vercel.json` run a shared demo on Vercel, with this folder as the project's root directory and `JWT_SECRET` and `DATA_KEY` set. Give it a PostgreSQL database too (`DATABASE_URL`, which the Vercel Marketplace sets when you connect one). Vercel runs several copies of the app, and without a shared database each keeps its own data in memory, so entries seem to come and go. The demo clears its database every day, and when a new version brings a different demo clinic, and refuses to start on one that holds a real clinic. Accounts and settings are locked. **Never use it for a real clinic.** A real installation is a server that stays on and has a disk, running `npm start`.

## Running on Render

Two files at the top of the repository describe the services. In Render: *New*, *Blueprint*, pick this repository, and choose the file under *Blueprint Path*.

| File | What it creates | Cost |
|---|---|---|
| `render-demo.yaml` | The shared demo, as one server. Everyone sees the same data, without a database | Free plan, but it sleeps when unused. `plan: starter` keeps it awake |
| `render.yaml` | A real installation: a server that stays on, and a disk | Paid server plan plus the disk |

**A real installation, step by step**

1. Choose `region` in `render.yaml` before the first deploy. It cannot be changed later.
2. Create a private bucket for backups with another company or region. Its key may read and write, but not delete. Set the bucket to expire files after, say, 90 days.
3. Create the Blueprint. Render asks for the email and backup settings; `APP_URL` can stay empty until you have your own domain.
4. **Copy `DATA_KEY` from the service's Environment page into a password manager.** Without it, neither the database nor any backup can be read.
5. Open the site, register your clinic, then set `SIGNUPS_OPEN` to `false`.
6. In the logs, look for `off-site backups: on` and `[backup] copied … off-site`.
7. Add your domain in Render, then set `APP_URL` to it.
8. Check that the audit log shows your own internet address, not one starting with `10.`.
9. Practise a restore, below, before entering a real patient.

Updates deploy when `main` changes and the tests pass. Each one means a short interruption, because only one copy can use the disk.

**Restoring on Render.** Set `RESTORE_BACKUP` to a backup's file name and save; the restart restores it, from the disk or from off-site storage. The database it replaces is kept beside it. Remove the setting afterwards. `npm run backup:list` in the service's shell lists the names.

`/api/health` (and `/healthz`) answers 200 with the uptime when the server and its database work, and 503 when they do not.

## Structure

```
db/        client.js (driver adapter), migrations/, tenant.js, repositories/, seed.js
server/    app.js, auth.js (sessions and permissions), billing.js (payment providers), services/ (rules), routes/ (HTTP)
scripts/   activate-plan.js, for whoever runs the server
public/    the staff app and booking page: ES modules and CSS, no build step
tests/     workflow, tenant isolation, roles, booking races, money
```

## How it holds together

**Tenancy** is enforced three ways. The clinic comes from the signed session, never the request. Every query goes through `tenantDb`, which supplies `:clinicId` and refuses SQL that does not use it. Foreign keys are composite `(clinic_id, id)`, so the database rejects a row pointing into another clinic.

**Roles**

| | Owner | Doctor | Reception |
|---|---|---|---|
| Queue, calendar, patient details | yes | yes | yes |
| Read notes and prescriptions | yes | yes | no |
| Write notes and prescriptions | own visits, if they see patients | own visits | no |
| Billing and cash drawer | yes | no | yes |
| Inventory | yes | no | yes |
| Send reminders | yes | yes, without balances | yes |
| Performance dashboard | yes | no | no |
| Staff, services, clinic settings, audit log | yes | no | no |

**Signing up** creates the clinic, its settings, its trial and the owner in one transaction, then opens a four-step guide at `/welcome`: clinic profile, first doctor, first service, booking link. Any step can be skipped. Progress stays on Today until the owner finishes or hides it.

**The front page** at `/` tells new clinics what ClinicOS does and leads to `/signup`. It is `server/home.html`, styled by `public/css/home.css`. Anyone signed in goes straight to the queue, and with `SIGNUPS_OPEN=false` the page gives way to sign-in. Set `DEMO_URL` to add links to a demo clinic. The picture shown when the address is shared is `public/social.png`.

**Accounts.** Clinics register at `/signup`; turn that off with `SIGNUPS_OPEN=false`. One email belongs to one clinic. Inviting someone or resetting a password creates a one-time link, which is emailed when email is set up and can always be copied. Links last 7 days (one hour when someone asks for their own reset), only their hash is stored, and a new one replaces the last. A new password, a reset or deactivation ends that person's existing sessions. People and services are deactivated or retired, never deleted, so history stays intact. Someone with open appointments cannot be deactivated, and a clinic always keeps one owner who can sign in.

If an owner is locked out and no other owner can help, whoever runs the server can create a link:

```bash
npm run reset-link -- owner@example.com
```

Add `--clear-two-factor` if they also lost their phone and recovery codes.

**Queue**: Scheduled → Checked in → In consultation → Completed, plus No-show and Cancelled. Tokens are issued in arrival order at check-in. Starting a consultation opens a visit, so every consultation can be documented and billed. Changes reach other open screens through server-sent events, which carry no patient data.

**Moving and time off.** A booked or missed appointment can move to another time, or another doctor who offers the service; it stays the same record. Time off covers one doctor or the whole clinic, for whole days or some hours. It closes those times at the desk and online, and lists the booked patients who need another time, but moves nobody by itself. Reception and the owner manage everyone's time off, doctors only their own.

**Documents** are at `/print/prescription/:visitId` and `/print/invoice/:invoiceId`: one A4 page each, saved as PDF from the browser's print dialog. Long ones shrink by up to 30% to stay on one page, then run on. They take the logo, accent colour, contact details and footer note from Settings, Clinic. A prescription leaves out the diagnosis and notes. Reception cannot open prescriptions.

**Inventory** quantities only change through a restock, a deduction or a corrected count, each written to `inventory_transactions` in the same step, so an item's quantity always equals the sum of its history. Items are removed, not deleted.

**WhatsApp and SMS** messages are written by ClinicOS and sent by a person. *Send via WhatsApp* opens WhatsApp with the text filled in; *Copy SMS text* puts it on the clipboard. `message_logs` records `opened`, because the app cannot see whether it was then sent; staff can mark it `sent`. The *Reminder sent* badge appears from the first log entry. Local phone numbers need a country code, given at sign-up (92 is filled in for Pakistan) or in Settings, Reminders. These are separate from the automatic email reminders.

**Money** is stored as integer hundredths, so three-decimal currencies such as KWD are not offered. The currency is fixed once a clinic has an invoice. Payments are append-only: setting an invoice back to Pending adds offsetting entries dated today.

**Metrics**
- Revenue: payments received that day, less reversals.
- No-show rate: no-shows ÷ (no-shows + bookings that arrived). Walk-ins are excluded.
- Average wait: check-in to consultation start.
- Utilisation: time in consultation ÷ the doctor's working hours. Overlaps count once.

## Plans

| | Trial, 14 days | Starter | Pro |
|---|---|---|---|
| People who see patients | 2 | 2 | no limit |
| Patients | 500 | 500 | no limit |
| Inventory, own logo and colour | yes | no | yes |

`subscriptions` holds one row per clinic, and `server/lib/plans.js` holds the table above. Limits are checked on the server, inside the transaction that adds the doctor or patient. A refusal is a 402 with the code `plan_limit`, which the screens turn into an offer to see the plans. Clinics from before plans existed were moved to Pro with no end date.

**When a plan ends**, nothing is deleted or hidden. Records open, existing patients are booked and treated, and exports work. New patients, new doctors, inventory and the online booking page stop until a plan is chosen. Paid plans get 7 extra days for a late transfer; trials do not. A clinic that reaches its patient limit also loses online booking, for known patients too, so that the page never reveals who is a patient.

**Getting paid.** Set `PRICE_STARTER`, `PRICE_PRO` and `BILLING_INSTRUCTIONS`, and owners see them in Settings, Billing and plan. When the money arrives:

```bash
node scripts/activate-plan.js their-clinic pro
```

`POST /api/webhooks/billing` does the same for a payment provider. It checks the signature and understands subscription events from Stripe and Lemon Squeezy, and ignores ones that arrive late or out of order. It is closed until `BILLING_WEBHOOK_SECRET` is set. **Opening a card payment page is not built**: `server/billing.js` says what it needs. It has been tested with sample events, not with a real account.

**Export** (Settings, Export): patients, appointments and invoices as CSV, for the owner only. Visit notes and prescriptions are not included.

## Email

Set `SMTP_URL`, `MAIL_FROM` and `APP_URL` (see `.env.example`). Any provider with SMTP works. Without them, development saves each message to `data/outbox/` as an `.eml` file, and production sends nothing: invitations fall back to copied links.

| Message | When |
|---|---|
| Booking confirmation | A booking is made online or at the desk, and there is an address |
| Reminder | 2 hours to 3 days before, as the clinic chooses. Skipped if the booking was made later than that, or the patient opted out |
| New time | An appointment is moved. Its reminder then follows the new time |
| Cancellation | The clinic cancels a booking the patient had been emailed about |
| Invitation, password reset | An owner creates one, or someone uses "Forgotten your password?" |

Confirmations and reminders link to a page where the patient can cancel, which frees the time, or stop reminders. The link is the only credential, so whoever has the email can do this.

- **Privacy.** Patient messages give the clinic, doctor, date and time. They leave out the service, the reason and the patient's name.
- **Abuse.** A clinic can email nobody but its owner until that owner confirms their address. The demo clinic never sends through a real mail server.
- **Delivery.** Messages are queued in the same transaction as the change behind them, and retried for about 14 hours. Settings, Email lists the last 100 and their state. A crash at the wrong moment can send one twice, but does not lose it.
- **"Sent" means the mail server took it.** Later bounces are not tracked. Set up SPF, DKIM and DMARC for the sending domain, or messages will land in spam.

## Security

**Audit log** (Settings, Audit log). Records sign-ins, failed sign-ins, and every opening or change of a patient, visit, appointment, invoice, staff member, service, stock count, prescription, plan, export or setting: who, when, from which address. It names the fields that changed, never their contents; invoices show the total before and after, and prescriptions the number of medicines. *Sensitive actions* leaves out everyday viewing and booking. A change and its entry are saved together or not at all. Repeat views by one person count once per ten minutes. Lists and searches are not logged, though they show names, phone numbers and allergies.

Entries are chained with a key kept outside the database, so editing, inserting or removing one is detected and shown. The exception: deleting the *newest* entries leaves a shorter chain that still looks whole. Compare with a backup if you suspect that.

**Two-factor sign-in** uses any authenticator app, with ten one-use recovery codes. An owner can require it for the whole clinic, and can clear it for someone who lost their phone. A password reset link does not bypass it.

**Failed sign-ins.** Eight in a row pause an account for 15 minutes. The message is the same for a wrong password, an unknown email and a paused account.

**Screen lock.** After 15 minutes without input, or on pressing `L`, the session ends on the server and the screen is covered. Signing back in returns to the same place with unsaved notes intact.

**Encryption at rest** (AES-256-GCM). Encrypted: visit reasons, diagnoses, notes, prescriptions, allergies, flags, reminder texts, and patients' email, address, date of birth and blood group. **Not encrypted**, because they are searched, linked or added up: patient names, phone numbers, appointment times, services and invoices. Use an encrypted disk for those. Records from earlier versions are encrypted at the next start.

**Backups.** One is made daily while the app runs, encrypted whole, read back and checked, and the newest 14 are kept in `BACKUP_DIR`. With the `BACKUP_S3_…` settings, each one is also copied to S3-compatible storage; a failed copy is retried hourly. A failed backup is logged with `[backup] FAILED`; watch for it.

```bash
npm run backup
```

```bash
npm run restore -- path/to/file.backup
```

Restoring needs the app stopped, checks the file first, and keeps the database it replaces.

**The key.** `DATA_KEY` opens all of this, backups included. Keep a copy away from the server: if it is lost, nobody can recover the data. To change it, set the new key, put the old one in `DATA_KEY_PREVIOUS`, and restart. Keep the old one listed so older backups and audit entries can still be read and verified.

## PostgreSQL

SQLite is the default and suits one server with a disk. Set `DATABASE_URL` to use PostgreSQL instead, which any number of servers can share. `db/postgres.js` and `db/client.js` implement the same contract, and nothing else knows which is in use.

- **Numbers, slots and stock** stay race-free because transactions of one clinic take turns, through a lock held in the database.
- **Backups are not made by ClinicOS** on PostgreSQL. Turn on your provider's backups and practise a restore.
- **Live screens:** with more than one server, set `LIVE_POLL_SECONDS` (4 works well). Screens then ask for changes instead of waiting for a server that may not know about them.
- **Rate limits** are counted by each server separately, so several servers allow proportionally more attempts. The pause after eight failed sign-ins is shared.
- **Existing data is not copied** from a SQLite file. There is no import yet.
- **Email and reminders** need a server that stays on. See below.

## A real installation on Vercel

`api/live.js` runs the real app on Vercel, apart from the demo in `api/index.js`. Set `NODE_ENV=production`, `DATABASE_URL`, `DATA_KEY`, `JWT_SECRET`, `TRUST_PROXY=1`, `APP_URL`, `ALLOWED_ORIGIN` and `LIVE_POLL_SECONDS=10`. It refuses to start without a database.

- **Email is off.** Invitations and password resets are links to copy, and no reminders go out by email.
- **Backups are the database provider's.** ClinicOS makes none here.
- `scripts/activate-plan.js` needs the same variables, so run it as a step of a deployment's build, or from a machine that has them.

## Before real patients

1. Set `NODE_ENV=production`, `JWT_SECRET` and `DATA_KEY`. The app refuses to start without the last two. Production does not create the demo clinic.
2. Serve over HTTPS, and set `TRUST_PROXY` behind a proxy, or every audit entry shows the proxy's address.
3. Set up email, then send yourself a test from Settings, Email. Your mail provider handles patient addresses and appointment times, so you may need a data-processing agreement with it (in the US, a BAA).
4. Use an encrypted disk, set up off-site backups, and practise a restore.
5. Have someone independent review the security, and check the health-privacy law where you operate (HIPAA, GDPR or local equivalents). This software alone does not make a clinic compliant.

Not built yet: moving many appointments at once, repeating time off, exporting visit notes, erasure of a patient, retention rules, automatic SMS or WhatsApp sending, stock deducted automatically by a treatment, moving an appointment from the email link (patients cancel and rebook), tax on invoices, a card payment page for clinics' subscriptions. Prescriptions are **not** checked against allergies; allergies are only displayed beside the builder.

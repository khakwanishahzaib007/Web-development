# ClinicOS

Multi-tenant practice management for small clinics, dentists and specialists.
Stage 1: core architecture, sign-in and roles, patient records, live queue and calendar, billing, public booking, owner analytics.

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
| okafor@demo.clinic | Doctor, general practice | demo1234 |
| fischer@demo.clinic | Doctor, dentistry | demo1234 |
| reception@demo.clinic | Reception | demo1234 |

The patient booking page is at `/book/harbour-street`. Press `?` in the app for keyboard shortcuts.

`npm test` runs the API suite on in-memory databases. `npm run db:reset` deletes the development database. Settings are listed in `.env.example`.

## Structure

```
db/        client.js (driver adapter), migrations/, tenant.js, repositories/, seed.js
server/    app.js, auth.js (sessions and permissions), services/ (rules), routes/ (HTTP)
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
| Write notes and prescriptions | no | own visits | no |
| Billing and cash drawer | yes | no | yes |
| Performance dashboard | yes | no | no |

**Queue**: Scheduled → Checked in → In consultation → Completed, plus No-show and Cancelled. Tokens are issued in arrival order at check-in. Starting a consultation opens a visit, so every consultation can be documented and billed. Changes reach other open screens through server-sent events, which carry no patient data.

**Money** is stored as integer cents. Payments are append-only: setting an invoice back to Pending adds offsetting entries dated today.

**Metrics**
- Revenue: payments received that day, less reversals.
- No-show rate: no-shows ÷ (no-shows + bookings that arrived). Walk-ins are excluded.
- Average wait: check-in to consultation start.
- Utilisation: time in consultation ÷ the doctor's working hours. Overlaps count once.

## Moving to PostgreSQL

1. Implement the contract documented at the top of `db/client.js` using `pg`, rewriting `:name` parameters to `$1…$n`.
2. Migrations and queries avoid SQLite-only syntax, but have not yet been run on PostgreSQL.
3. SQLite serialises writers, which is what makes slot, token and number allocation race-free. On PostgreSQL run `tx` as SERIALIZABLE with retries, or lock the clinic row first.
4. With more than one app server, back `server/lib/events.js` with LISTEN/NOTIFY and give the rate limiter a shared store.

## Before real patients

Set `NODE_ENV=production` and `JWT_SECRET`, serve over HTTPS, and set `TRUST_PROXY` behind a proxy. Production does not create the demo clinic.

Not built yet: clinic sign-up and staff management, password reset, audit log of record access, encryption at rest, backups, booking confirmations by SMS or email, tax on invoices. Prescriptions are **not** checked against allergies; allergies are only displayed beside the builder.

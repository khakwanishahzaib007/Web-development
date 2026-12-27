# Deploying ClinicOS

One small server is enough for many small clinics. These steps use a VPS from DigitalOcean, Hetzner or anyone similar, with Docker. HTTPS is set up for you. [Railway](#railway-instead) is at the end.

You need a server with **Ubuntu 24.04 and 2 GB of memory**, and a domain name. Choose a region allowed by the health-privacy rules your clinics follow, and turn on disk encryption if the provider offers it.

## 1. Point the domain at the server

At your domain provider, add an **A record**: name `app`, value the server's IP address. Wait until this prints that address:

```bash
dig +short app.yourclinic.com
```

## 2. Prepare the server

Sign in with `ssh root@SERVER_IP`, then install Docker and allow only SSH and the web through the firewall:

```bash
curl -fsSL https://get.docker.com | sh
```

```bash
ufw allow OpenSSH && ufw allow 80 && ufw allow 443 && ufw --force enable
```

## 3. Get the code

```bash
git clone https://github.com/khakwanishahzaib007/Web-development.git /opt/clinicos
```

```bash
cd /opt/clinicos/clinicos
```

If the repository is private, GitHub asks for a sign-in: use a read-only [deploy key](https://docs.github.com/en/authentication/connecting-to-github-with-ssh/managing-deploy-keys).

## 4. Write the settings

Change the domain on the second line, then run it all. It makes two new secret keys.

```bash
cat > .env <<EOF
DOMAIN=app.yourclinic.com
NODE_ENV=production
JWT_SECRET=$(openssl rand -base64 48)
DATA_KEY=$(openssl rand -base64 32)
EOF
chmod 600 .env
```

**Copy `DATA_KEY` into a password manager now.** It opens every patient record and every backup. If the server is lost and you have no copy, nobody can recover the data.

```bash
grep DATA_KEY .env
```

Add email, prices and payment instructions to the same file when you have them. `.env.example` explains each one.

## 5. Start it

```bash
docker compose up -d --build
```

The first time takes a few minutes. Then:

```bash
curl https://app.yourclinic.com/api/health
```

The answer should contain `"status":"ok"`. If not, look at `docker compose logs --tail 50`.

Open `https://app.yourclinic.com/signup` and register your first clinic. Check in Settings, Audit log, that the *From* column shows your own internet address.

## 6. Daily backups

ClinicOS makes an encrypted backup every day while it runs, and keeps the newest 14. This cron entry makes one at 2 am as well, so the time is yours to choose:

```bash
(crontab -l 2>/dev/null; echo '0 2 * * * cd /opt/clinicos/clinicos && docker compose exec -T app npm run -s backup >> /var/log/clinicos-backup.log 2>&1') | crontab -
```

Try it now, and see the list:

```bash
docker compose exec -T app npm run -s backup
```

```bash
docker compose exec -T app npm run -s backup:list
```

**These copies are on the same server.** If it is lost, so are they. Add the `BACKUP_S3_…` settings from `.env.example`, using a private bucket with another company, and run `docker compose up -d`. Every backup is then copied there too. Do this before entering real patients.

## 7. Turn on a clinic's plan when they pay

New clinics get 14 days free. After a bank transfer arrives, use the reference they gave, which is the end of their booking address:

```bash
docker compose exec app node scripts/activate-plan.js their-clinic pro
```

That adds one month, on top of any time already paid for. The clinic has it at once.

| Command ends with | What it does |
|---|---|
| `their-clinic starter --months 12` | A year of Starter |
| `their-clinic pro --until 2027-06-30` | Pro until a date |
| `their-clinic trial` | 14 more days of trial |
| `--list` | Every clinic, its plan and end date |

## Updating

Back up first, then fetch and restart. Screens reconnect by themselves after a few seconds.

```bash
docker compose exec -T app npm run -s backup && git pull && docker compose up -d --build
```

## Restoring a backup

Practise this once before you need it. Add the file's name from the list to `.env`:

```
RESTORE_BACKUP=clinicos-2026-01-31T020000Z.backup
```

```bash
docker compose up -d
```

The start restores it, from the server or from the bucket, and keeps the database it replaces beside it. Remove the line afterwards and run the same command again.

**On a new server**, follow steps 1 to 4 with your saved `DATA_KEY` and the `BACKUP_S3_…` settings, add `RESTORE_BACKUP`, and start.

## Look after it

- Have a free uptime monitor call `/api/health` every few minutes and message you when it does not answer 200.
- `docker compose logs app | grep FAILED` shows any backup that failed.
- Install security updates monthly: `apt update && apt upgrade -y`.
- `docker compose down` stops everything and keeps the data. **`docker compose down -v` deletes the data.**

## Railway instead

Railway runs the same `Dockerfile` and handles HTTPS. `docker-compose.yml` and the cron entry are not used.

1. New project, *Deploy from GitHub repo*, and set the service's **root directory** to `clinicos`.
2. Add a **volume** mounted at `/data`. Without it, every deploy erases the data.
3. Add the variables `JWT_SECRET` and `DATA_KEY` (made as in step 4), `TRUST_PROXY=1`, and `RAILWAY_RUN_UID=0`, because Railway's volumes belong to root.
4. Set the health check path to `/api/health`, and keep one replica: SQLite belongs to one server.
5. Generate a domain, then set `APP_URL` and `ALLOWED_ORIGIN` to it, starting with `https://`.
6. Add the `BACKUP_S3_…` settings. The daily backup runs inside the app and is copied there.

# Sakuna on a free Google Cloud VM

Moves the API from Render's free plan (0.1 CPU, sleeps after 15 minutes) to Google's **Always Free e2-micro**:
2 shared vCPUs, 1 GB RAM, 30 GB disk. It never sleeps. The database runs on the same VM, so every query is local.

**Free-tier rules (check [cloud.google.com/free](https://cloud.google.com/free) before you start):**
- One e2-micro, only in **us-west1 (Oregon), us-central1 (Iowa) or us-east1 (South Carolina)**.
- 30 GB **standard** persistent disk.
- 1 GB of outbound traffic a month (Sakuna's compressed JSON for one person is far below that).
- A card is needed to open the account. Set a **budget alert** (Billing > Budgets) of USD 1 so you hear about any charge.

What runs on it (`docker-compose.gce.yml`):
- **db:** Postgres 17 + pgvector.
- **api:** the same image Render ran.
- **caddy:** HTTPS with a free Let's Encrypt certificate.
- **ticker:** reminders every 10 minutes.
- **mcp:** optional (the Claude connector).

The website stays on Vercel.

## 1. Create the VM (Google Cloud console, about 10 minutes)

1. Create a project, then open **Compute Engine > VM instances > Create instance**.
2. **Region:** `us-central1`. **Machine type:** `e2-micro`.
3. **Boot disk:** Ubuntu 24.04 LTS (x86/64), **Standard persistent disk**, 30 GB.
4. **Firewall:** tick *Allow HTTP traffic* and *Allow HTTPS traffic*.
5. Create it, then note its **External IP**.
6. Make that IP permanent: **VPC network > IP addresses**, then on the VM's address choose **Promote to static**. Otherwise the IP can change after a restart.

## 2. A free hostname (needed for HTTPS)

1. Go to [duckdns.org](https://www.duckdns.org) and sign in.
2. Add a subdomain, e.g. `sakuna-you`, and set its IP to the VM's external IP.
3. Your hostname is now `sakuna-you.duckdns.org`.

## 3. A GitHub token to pull your images

Your server images are private packages on GitHub.
1. Go to GitHub **Settings > Developer settings > Personal access tokens > Tokens (classic)**.
2. Create a token with **`read:packages`** and **`repo`** (repo lets the VM clone this private repository).
3. Give it a 90-day expiry.

## 4. Set up the VM

Click **SSH** next to the VM in the console, then run:

```bash
git clone https://<token>@github.com/sakunadew99/ai-agent-personal.git sakuna && cd sakuna
SITE=sakuna-you.duckdns.org GHCR_OWNER=sakunadew99 GHCR_TOKEN=<token> bash infra/gce/setup.sh
```

The first run installs swap and Docker, then creates `/opt/sakuna/.env` with new random secrets and stops.

1. Open the file with `nano /opt/sakuna/.env`.
2. Copy these from Render (**Dashboard > sakuna-api > Environment**):
   - `OPENAI_API_KEY`
   - `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`
   - **`TOKEN_ENCRYPTION_KEY` (must be the same value, or the saved Gmail/Drive connection can't be read)**
   - `HF_TOKEN` if you set one
3. Set `CORS_ORIGINS` to your Vercel address.
4. Save with Ctrl+O, Enter, Ctrl+X, then run the same `setup.sh` command again.

The second run starts the database and stops, ready for your data.

## 5. Copy your data from Supabase

In Supabase go to **Connect > Session pooler** (port **5432**) and copy the URI, with your database password filled in. Then:

```bash
cd /opt/sakuna
OLD_DATABASE_URL='postgresql://postgres.<ref>:<password>@aws-0-ap-south-1.pooler.supabase.com:5432/postgres' bash move-db.sh
```

What the script does:
1. Copies every table and checks the counts of users, tasks, expenses, income, habits and journal entries (old vs new).
2. Starts the API, which applies any newer migrations by itself.

Supabase is only read, so it stays as your backup.

Check that it works: `curl https://sakuna-you.duckdns.org/health` should show `"database":"ok"`.

## 6. Point everything at the VM

- **Phone:** if the app says your session ended, sign in again. Otherwise go to **Settings > Sign out**. On the sign-in screen, tap **Server · … · Change**, enter `https://sakuna-you.duckdns.org` and sign in.
- **Website (Vercel):** set the environment variable `API_INTERNAL_URL` to `https://sakuna-you.duckdns.org` (Project > Settings > Environment Variables), then redeploy.
- **GitHub Actions:** disable the **Worker tick** workflow (Actions > Worker tick > ⋯ > Disable). The VM's ticker does this job now, without GitHub's delays.
- **Render:** suspend the service after a few days of everything working, and keep Supabase until you've made a backup on the VM.

## Everyday commands (on the VM, in /opt/sakuna)

All of these start with `sudo docker compose --env-file compose.env -f docker-compose.gce.yml`:

| Task | Command (after that prefix) |
|---|---|
| Update to the newest version (after a push) | `pull && …the same prefix… up -d` |
| API logs | `logs -f api` |
| Restart | `restart api` |
| Turn on the Claude connector (/mcp) | `--profile mcp up -d` |
| Back up your data to a file | `exec -T db pg_dump -U sakuna -Fc sakuna > ~/sakuna-$(date +%F).dump` |

**Limits to know:**
- 1 GB of RAM is small. The setup adds 2 GB of swap and memory caps per service, so a burst slows down instead of crashing.
- The US region adds about 0.25 s per request from Sri Lanka. That's still far faster than Render's free plan, where even an empty request took 1–4 s.

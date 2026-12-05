# Backend on Vercel (free, no card), next to Supabase in Mumbai

The API and the MCP server run as one Python function (`index.py` at the repo root) in **Mumbai (`bom1`)**, the same city as the
Supabase database. That's much faster than Render's free plan (0.1 CPU, Singapore). The website stays in its own
Vercel project (Root Directory `apps/web`).

**Free Hobby plan limits (check vercel.com/pricing):**
- 4 hours of *active* CPU a month. Time spent waiting for the database or OpenAI doesn't count, and one person uses far less.
- Requests up to about 4.5 MB (very large uploads fail).
- The first request after a few idle minutes takes about 2–5 s.
- If a month's limit were ever used up, the project pauses until the next month.

Files: `vercel.json` (region, time limit, files to include), `requirements.txt` (the backend's and MCP's own
lists, kept in sync by a test), `index.py` at the repo root (entrypoint: Vercel's Python preset finds `app` there and sends every request to it), `.github/workflows/db-migrate.yml` (database migrations: Vercel doesn't run them).

## 1. Create the project (5 min)
1. Go to **vercel.com**, sign in with **GitHub**, and choose the free **Hobby** plan.
2. **Add New → Project → Import** `ai-agent-personal`.
3. Vercel lists the apps it found ("Services"). On the **`sakuna-api` · Python · `/`** row click **Import single project**. Then: **Project Name** `sakuna-api`, **Root Directory** `./`, **Application Preset** **Python** (not "Services"). Build Command stays *None*.
4. Leave the Build settings empty. Don't deploy yet: open **Environment Variables** first (step 2).

## 2. Environment variables (copy from Render)
Open Render → **sakuna-api → Environment** and copy each value into Vercel with the **same name**:

| Name | Note |
|---|---|
| `DATABASE_URL` | Same Supabase address. If Vercel later shows "too many connections", use the Supabase **Transaction pooler** (port 6543) address instead. |
| `JWT_SECRET` | **Same value**, so your phone stays signed in |
| `SERVICE_TOKEN` | **Same value**, so the GitHub "Worker tick" keeps working |
| `TOKEN_ENCRYPTION_KEY` | **Same value**, or the saved Gmail/Drive/Calendar connection can't be read |
| `OPENAI_API_KEY`, `HF_TOKEN` | Your AI keys |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` | Unchanged |
| `CORS_ORIGINS` | Unchanged (your website address) |
| `REGISTRATION_OPEN` | `false` |
| `ENVIRONMENT` | `production` |

Tip: Vercel's Environment Variables box accepts a pasted `NAME=value` list, one per line.

Click **Deploy** and wait for "Congratulations" (about 2 minutes).

## 3. Check it
Open **Project → Domains** and copy the production address, e.g. `https://sakuna-api.vercel.app`. Use this one, not a
long deployment-specific URL, which may be password-protected. Then open:
- `https://sakuna-api.vercel.app/health` → `{"status":"ok","database":"ok",...}`
- `https://sakuna-api.vercel.app/api/v1/hq/scene` → the 3D office page

Also check **Settings → Functions**: the region should be **Mumbai (bom1)**.

## 4. Database migrations (once)
GitHub → repo → **Settings → Secrets and variables → Actions → New repository secret**:
`MIGRATE_DATABASE_URL` = the same value as `DATABASE_URL`. Then **Actions → Migrate database → Run workflow**.
It shows the current version, applies anything new, and from now on runs by itself whenever a new migration is pushed.

## 5. Point everything at the new address
- **Phone:** if the app asks you to sign in, do so; otherwise go to Settings → **Sign out**. On the sign-in screen tap **Server · … · Change**, enter `https://sakuna-api.vercel.app` and sign in. For future APKs, enter this address as `api_url` in the **Android APK** workflow.
- **Website:** in the *website* Vercel project, go to Settings → Environment Variables and set `API_INTERNAL_URL` = `https://sakuna-api.vercel.app` → **Redeploy**.
- **Reminders:** GitHub → Settings → **Environments → RENDER_SERVICE_TOKEN** → variable `API_BASE_URL` = `https://sakuna-api.vercel.app`. The Worker tick then keeps reminders going every 10 minutes and keeps the function warm.
- **Claude connector (MCP):** your connector address becomes `https://sakuna-api.vercel.app/mcp`. Test it once; it's the part least proven on Vercel.

## 6. After a few good days
- Watch **Vercel → Usage → Fluid Active CPU** (out of 4 h a month).
- When everything works, **suspend the Render service** (Render → Settings → Suspend). Supabase stays as it is: it *is* your database.

## If something breaks
| Symptom | Look at | Usual fix |
|---|---|---|
| Deploy fails while installing | Vercel → Deployments → the failed one → Build Logs | Send the last lines to Claude |
| `/health` → 500 | Vercel → Logs | A missing or mistyped variable (`DATABASE_URL`, `JWT_SECRET`) |
| "too many connections" | Vercel → Logs | `DATABASE_URL` → Supabase Transaction pooler (port 6543) |
| App says the session ended | Phone | `JWT_SECRET` differs from Render: copy the same value, or just sign in again |
| Gmail/Drive disconnected | Settings → Integrations | `TOKEN_ENCRYPTION_KEY` must match Render's |

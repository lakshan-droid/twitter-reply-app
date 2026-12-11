# Engine worker on Oracle Cloud (Always Free)

The worker (`backend/worker.mjs`) runs the background jobs: account watching, the
scheduled Hey Open fetch (9/13/17/21 IST), rescoring, reply drafts, news and learning.
It must use the **production Supabase database** (`SUPABASE_DB_URL`); it refuses to
start without it. Run exactly one worker: a second one waits until the first stops.

## 1. Create the VM (Oracle console)

1. Sign up at cloud.oracle.com. Pick a home region near you (e.g. India West (Mumbai)
   or India South (Hyderabad)): it cannot be changed later.
2. Recommended: **Upgrade to Pay As You Go** (Billing → Upgrade). Always Free resources
   stay $0, and Oracle stops reclaiming "idle" free VMs — the worker uses little CPU.
3. Compute → Instances → **Create instance**
   - Image: **Canonical Ubuntu 24.04**
   - Shape: **Ampere → VM.Standard.A1.Flex**, 1 OCPU, 6 GB memory (Always Free eligible).
     "Out of capacity"? Retry later or pick another availability domain.
     Fallback: VM.Standard.E2.1.Micro (AMD, 1 GB — the script adds swap).
   - Networking: defaults (public IPv4). No inbound ports are needed besides SSH.
   - SSH keys: upload your public key, or download the generated private key.
4. Note the public IP. Connect: `ssh ubuntu@<public-ip>` (add `-i <key file>` if needed).

## 2. Install the worker (on the VM)

```bash
curl -fsSL https://raw.githubusercontent.com/lakshan-droid/twitter-reply-app/main/deploy/oracle/setup.sh -o setup.sh
# private repo? copy it from your Mac instead:  scp deploy/oracle/setup.sh ubuntu@<ip>:
bash setup.sh
```

The first run installs Node 22 and prints a **deploy key**. Add it on GitHub:
repo → Settings → Deploy keys → Add deploy key (read-only). Then run `bash setup.sh`
again: it clones `main` into `/opt/xreply`, installs packages and the systemd service.

## 3. Add the keys

```bash
nano /opt/xreply/.env
chmod 600 /opt/xreply/.env
```

Paste the same values as your local `.env`, plus:

```
SUPABASE_DB_URL=postgresql://...   # Supabase → Connect → Connection pooling (transaction or session pooler)
```

Needed by the worker: `SUPABASE_DB_URL`, `SUPABASE_URL`, `SUPABASE_SECRET_KEY`,
`X_API_BEARER_TOKEN`, `TOKEN_ENCRYPTION_KEY`, and the AI key (`OPENLEDGER_API_KEY`).

## 4. Start it

```bash
sudo systemctl enable --now xreply-worker
journalctl -u xreply-worker -f
```

The first log line must say `on Supabase Postgres`. It restarts on crash and on reboot.

## Everyday commands

| What | Command |
|---|---|
| Live logs | `journalctl -u xreply-worker -f` |
| Status | `systemctl status xreply-worker` |
| Deploy new code (after merging to `main`) | `bash /opt/xreply/deploy/oracle/update.sh` |
| Stop | `sudo systemctl stop xreply-worker` |

Optional backup: `/api/cron/scheduled-fetch` runs the scheduled fetch on Vercel. To use it,
set `CRON_SECRET` in Vercel and add to vercel.json (Vercel Pro; Hobby allows daily crons only):
`"crons": [{ "path": "/api/cron/scheduled-fetch", "schedule": "30 3,7,11,15 * * *" }]`.
Each slot is claimed once in the shared database, so the fetch is never bought twice.
